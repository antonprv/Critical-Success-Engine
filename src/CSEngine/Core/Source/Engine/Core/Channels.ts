// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	LocalAreas, ReadValue, SlotReader, SlotWriter, WriteValue,
	type StreamBatch,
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
export class ChannelHub {
	private _send: ( ( channel: string, payload: unknown ) => void )
		| null = null;

	private _sendBatch: ( ( batch: StreamBatch ) => void ) | null = null;

	// the messages so far, after their count
	private readonly _batch = new SlotWriter( LocalAreas() );

	private _batchCount = 0;

	private _flushScheduled = false;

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
	public ConnectBatched( send: ( batch: StreamBatch ) => void ): void {
		this._sendBatch = send;
		for ( const [channel, payload] of this._waiting.splice( 0 ) ) {
			this.Add( channel, payload );
		}
	}

	public Post( channel: string, payload: unknown ): void {
		if ( this._send ) {
			this._send( channel, payload );
		}
		else if ( this._sendBatch ) {
			this.Add( channel, payload );
		}
		else {
			this._waiting.push( [channel, payload] );
		}
	}

	/** Sends the batch so far now (the end of a frame). */
	public Flush(): void {
		if ( this._batchCount === 0 ) {
			return;
		}
		this._batch.Areas.Numbers[0] = this._batchCount;
		const batch = this._batch.ToBatch();

		this._batchCount = 0;
		this._sendBatch!( batch );
	}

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
	public Receive( batch: StreamBatch ): void {
		const reader = new SlotReader( batch );

		for ( let count = reader.Number(); count > 0; count-- ) {
			const channel = reader.String();
			this.Deliver( channel, ReadValue( reader ) );
		}
	}

	private Add( channel: string, payload: unknown ): void {
		if ( this._batchCount === 0 ) {
			this._batch.Reset().Number( 0 );
		}
		this._batch.String( channel );
		WriteValue( this._batch, payload );
		this._batchCount++;
		if ( !this._flushScheduled ) {
			this._flushScheduled = true;
			queueMicrotask( () => {
				this._flushScheduled = false;
				this.Flush();
			} );
		}
	}
}
