// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSBufferPool } from "../Common/BufferPool";

/** Snapshot buffers kept for reuse: a few steps can be in flight at once. */
const SnapshotPoolSize = 6;

/**
 * Pooled buffers for one physics step's body and character rows.
 * PhysicsStepRows fills them. PhysicsWorld still chooses the step.
 */
export class CSPhysicsStepSnapshots {
	private readonly _pool = new CSBufferPool( SnapshotPoolSize, 1024 );

	/**
	 * A Float64 view of a pooled buffer with room for `count` numbers.
	 * The buffer may be larger than that.
	 */
	public TakeDoubles( count: number ): Float64Array<ArrayBuffer> {
		return new Float64Array<ArrayBuffer>( this._pool.Take( count * 8 ) );
	}

	/** Buffers the game logic read and gave back. */
	public Return( buffers: readonly ArrayBuffer[] ): void {
		this._pool.ReturnAll( buffers );
	}
}

/** @deprecated Use CSPhysicsStepSnapshots. */
export { CSPhysicsStepSnapshots as PhysicsStepSnapshots };
