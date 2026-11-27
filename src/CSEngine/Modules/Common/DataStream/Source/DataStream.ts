// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Cross } from "./Crossings.ts";
import { CSDataTag, TagOf, type TTagLike } from "./DataTag.ts";
import { CSObservable, CSSubscription } from "./Observable.ts";
import {
	LocalAreas, ReadValue, CSSlotReader, CSSlotWriter, WriteValue,
	type FStreamBatch,
} from "./SlotCodec.ts";

type IStreamHandler = ( value: unknown ) => void;

/**
 * The other side of a stream: another worker, the main thread, or the .NET
 * runtime (C# scripts). Batches go both ways: three typed arrays of their own
 * (SlotCodec.ts), nothing encoded.
 */
export interface IStreamLink {
	Send( batch: FStreamBatch ): void;
	/**
	 * Called once on connect with the function that takes the other side's
	 * batches.
	 */
	OnReceive( receive: ( batch: FStreamBatch ) => void ): void;
}

/** @deprecated Use IStreamLink. */
export type { IStreamLink as StreamLink };

export interface FDataStreamOptions {
	/** Where exceptions thrown by subscribers go (default: console.error). */
	OnError?: ( error: unknown ) => void;
	/** The starting size of the Post queue's ring buffer (it grows). */
	QueueCapacity?: number;
}

/** @deprecated Use FDataStreamOptions. */
export type { FDataStreamOptions as DataStreamOptions };

// What a batch entry says, as its first element.
const Announce = 0;
const Withdraw = 1;
const Message = 2;

/**
 * Subscribers of one tag: a dense array whose removed slots are null until the
 * delivery in progress ends.
 */
interface FStreamListeners {
	Handlers: ( IStreamHandler | null )[];
	Live: number;
	Dirty: boolean;
}

/**
 * Tagged messages: anything publishes on a tag, anything subscribes to a tag,
 * and none of them knows the others (CSDataStream plan, after R3).
 *
 * - `Publish` delivers synchronously to the tag's subscribers, in subscription
 *   order; `Post` queues (a ring buffer) and `Flush` delivers the queue, once a
 *   frame.
 * - `Observe` gives an {@link CSObservable} with R3-style operators.
 * - `Connect` joins another stream (a worker, C#): a message crosses only to
 *   tags the other side subscribes to, written into typed areas (a count, then
 *   each entry's kind, tag and value; SlotCodec.ts) and sent in one batch per
 *   Flush. Values are plain data (numbers, strings, arrays, objects, bytes);
 *   C# sees them as its own types.
 */
export class CSDataStream {
	private readonly _listeners: ( FStreamListeners | undefined )[] = [];

	private _delivering = 0;

	private readonly _dirty: FStreamListeners[] = [];

	private readonly _onError: ( error: unknown ) => void;

	// The Post queue: a ring of (tag, value) pairs.
	private _queueTags: CSDataTag<unknown>[];

	private _queueValues: unknown[];

	private _head = 0;

	private _count = 0;

	// The link to the other side.
	private _link: IStreamLink | null = null;

	private readonly _remote = new Set<number>();

	// the entries for the other side, after their count
	private readonly _out = new CSSlotWriter( LocalAreas() );

	private _outCount = 0;

	public constructor( options: FDataStreamOptions = {} ) {
		this._onError = options.OnError
			?? ( ( error ) => console.error(
				"DataStream subscriber failed:",
				error,
			) );
		this._out.Number( 0 );
		const capacity = options.QueueCapacity ?? 64;
		this._queueTags = new Array<CSDataTag<unknown>>( capacity );
		this._queueValues = new Array<unknown>( capacity );
	}

	/** Messages posted and not flushed yet. */
	public get Pending(): number {
		return this._count;
	}

	public SubscriberCount( tag: TTagLike<unknown> ): number {
		return this._listeners[TagOf( tag ).Id]?.Live ?? 0;
	}

	/**
	 * Delivers `value` now to the tag's subscribers (and, at the next Flush, to
	 * the other side's).
	 */
	public Publish<T>( tag: TTagLike<T>, value: T ): void {
		const resolved = TagOf( tag );
		this.DeliverInternal( resolved.Id, value );
		if ( this._remote.has( resolved.Id ) ) {
			this.EnqueueInternal( Message, resolved.Name, value );
		}
	}

	/** Queues `value`; Flush delivers it, in order. */
	public Post<T>( tag: TTagLike<T>, value: T ): void {
		if ( this._count === this._queueTags.length ) {
			this.GrowQueueInternal();
		}
		const index = ( this._head + this._count ) % this._queueTags.length;
		this._queueTags[index] = TagOf( tag ) as CSDataTag<unknown>;
		this._queueValues[index] = value;
		this._count++;
	}

	/**
	 * Delivers the queue (messages posted meanwhile included) and sends the
	 * other side what it asked for.
	 */
	public Flush(): void {
		while ( this._count > 0 ) {
			const tag = this._queueTags[this._head]!;
			const value = this._queueValues[this._head];
			this._queueValues[this._head] = undefined;
			this._head = ( this._head + 1 ) % this._queueTags.length;
			this._count--;
			this.Publish( tag, value );
		}
		if ( this._link && this._outCount > 0 ) {
			this._out.Areas.Numbers[0] = this._outCount;
			const batch = this._out.ToBatch();

			this.ResetOutInternal();
			Cross( BatchBytes( batch ) );
			this._link.Send( batch );
		}
	}

	public Subscribe<T>(
		tag: TTagLike<T>,
		handler: ( value: T ) => void,
	): CSSubscription {
		const resolved = TagOf( tag );
		let listeners = this._listeners[resolved.Id];

		if ( !listeners ) {
			listeners = { Handlers: [], Live: 0, Dirty: false };
			this._listeners[resolved.Id] = listeners;
		}
		const stored = handler as IStreamHandler;
		listeners.Handlers.push( stored );
		listeners.Live++;
		if ( listeners.Live === 1 && this._link ) {
			this.EnqueueInternal( Announce, resolved.Name );
		}

		// (a CSSubscription runs this once)
		return new CSSubscription( () => {
			const index = listeners.Handlers.indexOf( stored );
			listeners.Live--;
			if ( this._delivering > 0 ) {
				listeners.Handlers[index] = null;
				if ( !listeners.Dirty ) {
					listeners.Dirty = true;
					this._dirty.push( listeners );
				}
			}
			else {
				listeners.Handlers.splice( index, 1 );
			}
			if ( listeners.Live === 0 && this._link ) {
				this.EnqueueInternal( Withdraw, resolved.Name );
			}
		} );
	}

	/** The tag's messages as an CSObservable. */
	public Observe<T>( tag: TTagLike<T> ): CSObservable<T> {
		return CSObservable.From<T>( ( next ) => {
			const subscription = this.Subscribe( tag, next );

			return () => subscription.Dispose();
		} );
	}

	/**
	 * Joins the other side: from now on it hears the tags it subscribes to, and
	 * this stream the ones it does.
	 */
	public Connect( link: IStreamLink ): void {
		this._link = link;
		link.OnReceive( ( batch ) => this.ReceiveInternal( batch ) );
		this._listeners.forEach( ( listeners, id ) => {
			if ( listeners && listeners.Live > 0 ) {
				this.EnqueueInternal( Announce, CSDataTag.ById( id ).Name );
			}
		} );
	}

	public Disconnect(): void {
		this._link = null;
		this._remote.clear();
		this.ResetOutInternal();
	}

	private ResetOutInternal(): void {
		this._out.Reset().Number( 0 );
		this._outCount = 0;
	}

	/** Drops every subscriber and every queued message (the link stays). */
	public Clear(): void {
		this._listeners.length = 0;
		this._queueValues.fill( undefined );
		this._head = 0;
		this._count = 0;
	}

	private DeliverInternal( id: number, value: unknown ): void {
		const listeners = this._listeners[id];

		if ( !listeners || listeners.Live === 0 ) {
			return;
		}
		const handlers = listeners.Handlers;
		const length = handlers.length;
		this._delivering++;
		try {
			for ( let i = 0; i < length; i++ ) {
				const handler = handlers[i];

				if ( handler ) {
					try {
						handler( value );
					}
					catch ( error ) {
						this._onError( error );
					}
				}
			}
		}
		finally {
			this._delivering--;
			if ( this._delivering === 0 && this._dirty.length > 0 ) {
				for ( const dirty of this._dirty.splice( 0 ) ) {
					dirty.Handlers = dirty.Handlers.filter(
						( handler ) => handler !== null,
					);
					dirty.Dirty = false;
				}
			}
		}
	}

	private EnqueueInternal( kind: number, name: string, value?: unknown ): void {
		this._out.Number( kind );
		this._out.String( name );
		if ( kind === Message ) {
			WriteValue( this._out, value );
		}
		this._outCount++;
	}

	private ReceiveInternal( batch: FStreamBatch ): void {
		Cross( BatchBytes( batch ) );
		try {
			const reader = new CSSlotReader( batch );
			const count = reader.Number();

			for ( let i = 0; i < count; i++ ) {
				const kind = reader.Number();
				const tag = TagOf( reader.String() );

				if ( kind === Announce ) {
					this._remote.add( tag.Id );
				}
				else if ( kind === Withdraw ) {
					this._remote.delete( tag.Id );
				}
				else if ( kind === Message ) {
					// from the other side: delivered here, never sent back
					this.DeliverInternal( tag.Id, ReadValue( reader ) );
				}
				else {
					throw new TypeError( `unknown entry kind ${ kind }` );
				}
			}
		}
		catch ( error ) {
			throw new Error(
				"DataStream: malformed batch from the other side "
					+ `(${ String( error ) })`,
			);
		}
	}

	private GrowQueueInternal(): void {
		const capacity = this._queueTags.length * 2;
		const tags = new Array<CSDataTag<unknown>>( capacity );
		const values = new Array<unknown>( capacity );

		for ( let i = 0; i < this._count; i++ ) {
			const index = ( this._head + i ) % this._queueTags.length;
			tags[i] = this._queueTags[index]!;
			values[i] = this._queueValues[index];
		}
		this._queueTags = tags;
		this._queueValues = values;
		this._head = 0;
	}
}

/** The bytes a batch takes. */
function BatchBytes( batch: FStreamBatch ): number {
	return batch.Numbers.byteLength + batch.Chars.byteLength
		+ batch.Bytes.byteLength;
}

/** @deprecated Use CSDataStream. */
export { CSDataStream as DataStream };
