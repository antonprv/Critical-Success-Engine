// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";

/**
 * Buffers that go back and forth between two threads (transferred, so never
 * copied): the sender takes one, fills it and transfers it, the receiver reads
 * it and hands it back with its next message. Nothing is made once the pool
 * has them - and taking or returning one makes nothing either (the slots are
 * a fixed array with a count: a shrinking array would be re-made by V8).
 */
export class CSBufferPool {
	private readonly _buffers: ( ArrayBuffer | null )[];

	private _count = 0;

	/**
	 * keep: how many it holds (the larger ones stay); minBytes: the least a
	 * new buffer has.
	 */
	public constructor(
		private readonly _keep: number,
		private readonly _minBytes: number,
	) {
		this._buffers = new Array<ArrayBuffer | null>( _keep ).fill( null );
	}

	public get Count(): number {
		return this._count;
	}

	/**
	 * The smallest returned one of at least `bytes` (the large ones stay for
	 * large needs), else a new one with room to grow.
	 */
	public Take( bytes: number ): ArrayBuffer {
		const buffers = this._buffers;
		let best = -1;

		// from the last returned: of two alike, the one just given back
		for ( let i = this._count - 1; i >= 0; i-- ) {
			const size = buffers[i]!.byteLength;

			if ( size >= bytes
				&& ( best < 0 || size < buffers[best]!.byteLength ) ) {
				best = i;
			}
		}
		if ( best < 0 ) {
			return new ArrayBuffer( FMath.Max( bytes * 2, this._minBytes ) );
		}
		const buffer = buffers[best]!;

		this._count--;
		buffers[best] = buffers[this._count]!;
		buffers[this._count] = null;
		return buffer;
	}

	/** A buffer back; over the limit, the smallest one goes. */
	public Return( buffer: ArrayBuffer ): void {
		const buffers = this._buffers;

		// a transferred-away buffer reads as empty: nothing to keep
		if ( buffer.byteLength === 0 ) {
			return;
		}
		if ( this._count < this._keep ) {
			buffers[this._count++] = buffer;
			return;
		}
		let smallest = -1;
		let bytes = buffer.byteLength;

		for ( let i = 0; i < this._count; i++ ) {
			if ( buffers[i]!.byteLength < bytes ) {
				bytes = buffers[i]!.byteLength;
				smallest = i;
			}
		}
		if ( smallest >= 0 ) {
			buffers[smallest] = buffer;
		}
	}

	public ReturnAll( buffers: readonly ArrayBuffer[] ): void {
		for ( let i = 0; i < buffers.length; i++ ) {
			this.Return( buffers[i]! );
		}
	}
}

/** Legacy constructor name. Same function as {@link CSBufferPool}. */
export { CSBufferPool as BufferPool };
