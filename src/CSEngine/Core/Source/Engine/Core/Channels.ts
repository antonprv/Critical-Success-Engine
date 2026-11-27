// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, ReadValue, CSSlotReader, CSSlotWriter, WriteValue,
	type FStreamBatch,
} from "@cse/datastream";

/**
 * Named message channels between this thread and the other side (the game logic
 * worker and the main thread): plugins talk over them without the engine
 * knowing their messages. Posts made before the thread is connected wait.
 *
 * Across threads (ConnectBatched) the messages go in batches: everything
 * posted in one synchronous run (a frame's scripts, a click's handlers) is
 * one batch of typed arrays (a count, then each channel and payload;
 * SlotCodec), one postMessage with its buffers transferred - nothing encoded.
 * Payloads are plain data.
 */
export class CSChannelHub {
	private _send: ( ( channel: string, payload: unknown ) => void )
		| null = null;

	private _sendBatch: ( ( batch: FStreamBatch ) => void ) | null = null;

	// the messages so far (encoded when they go), and where each keyed one is
	private readonly _pending: [string, unknown][] = [];

	private readonly _keyed = new Map<string, number>();

	// a batch is encoded into these
	private readonly _batch = new CSSlotWriter( LocalAreas() );

	private bFlushScheduled = false;

	private readonly _waiting: [string, unknown][] = [];

	private readonly _handlers = new Map<
		string,
		Set<( payload: unknown ) => void>
	>();

	public get Connected(): boolean {
		return this._send !== null || this._sendBatch !== null;
	}

	/**
	 * Connects a transport of single messages (the same thread, tests);
	 * anything posted before goes out now, in order.
	 */
	public Connect(
		send: ( channel: string, payload: unknown ) => void,
	): void {
		this._send = send;
		for ( const [channel, payload] of this._waiting.splice( 0 ) ) {
			send( channel, payload );
		}
	}

	/**
	 * Connects a transport of batches (another thread); anything posted before
	 * goes out with the first batch.
	 */
	public ConnectBatched( send: ( batch: FStreamBatch ) => void ): void {
		this._sendBatch = send;
		for ( const [channel, payload] of this._waiting.splice( 0 ) ) {
			this.AddInternal( channel, null, payload );
		}
	}

	public Post( channel: string, payload: unknown ): void {
		this.PostLatest( channel, null, payload );
	}

	/**
	 * Posts a value that replaces the last one of the same key not sent yet
	 * (a widget's text): a batch waiting for the other side keeps the newest
	 * of each key, in the place of the first, instead of all of them.
	 */
	public PostLatest(
		channel: string,
		key: string | null,
		payload: unknown,
	): void {
		if ( this._send ) {
			this._send( channel, payload );
		}
		else if ( this._sendBatch ) {
			this.AddInternal( channel, key, payload );
		}
		else {
			this._waiting.push( [channel, payload] );
		}
	}

	/**
	 * Sends the batch so far now (the end of a frame) - unless the last one
	 * isn't taken yet: then it waits and grows, and goes when the other side
	 * says it took the last (a batch is acknowledged as it is delivered). A
	 * side posting faster than the other can take - a game at thousands of
	 * frames a second, a page that draws its UI at the display's rate - so
	 * sends fewer, larger batches instead of a queue that never ends.
	 */
	public Flush(): void {
		if ( this._pending.length === 0 || this.bUnacknowledged ) {
			return;
		}
		const writer = this._batch.Reset();

		writer.Number( this._pending.length );
		for ( const [channel, payload] of this._pending ) {
			writer.String( channel );
			WriteValue( writer, payload );
		}
		this._pending.length = 0;
		this._keyed.clear();
		this.bUnacknowledged = true;
		this._sendBatch!( writer.ToBatch() );
	}

	/** A batch sent, its acknowledgement not back yet. */
	private bUnacknowledged = false;

	/** Subscribes to a channel; returns the unsubscribe function. */
	public On(
		channel: string,
		handler: ( payload: unknown ) => void,
	): () => void {
		const handlers = this._handlers.get( channel ) ?? new Set();
		handlers.add( handler );
		this._handlers.set( channel, handlers );
		return () => handlers.delete( handler );
	}

	/** Called by the engine with what arrived from the other side. */
	public Deliver( channel: string, payload: unknown ): void {
		for ( const handler of [...( this._handlers.get( channel ) ?? [] )] ) {
			handler( payload );
		}
	}

	/** Called by the engine with a batch from the other side. */
	public Receive( batch: FStreamBatch ): void {
		const reader = new CSSlotReader( batch );
		const count = reader.Number();

		// an acknowledgement (a count of -1): the next batch may go
		if ( count < 0 ) {
			this.bUnacknowledged = false;
			this.Flush();
			return;
		}
		for ( let left = count; left > 0; left-- ) {
			const channel = reader.String();
			this.Deliver( channel, ReadValue( reader ) );
		}
		this._sendBatch?.(
			{
				Numbers: Float64Array.of( -1 ),
				Chars: new Uint16Array(),
				Bytes: new Uint8Array(),
			},
		);
	}

	private AddInternal( channel: string, key: string | null, payload: unknown ): void {
		// (keys are a channel's own)
		const slot = key === null ? null : `${ channel }\u0000${ key }`;
		const at = slot === null ? undefined : this._keyed.get( slot );

		if ( at === undefined ) {
			if ( slot !== null ) {
				this._keyed.set( slot, this._pending.length );
			}
			this._pending.push( [ channel, payload ] );
		}
		else {
			this._pending[at]![1] = payload;
		}
		if ( !this.bFlushScheduled ) {
			this.bFlushScheduled = true;
			queueMicrotask( () => {
				this.bFlushScheduled = false;
				this.Flush();
			} );
		}
	}
}

/** @deprecated Use CSChannelHub. */
export { CSChannelHub as ChannelHub };
