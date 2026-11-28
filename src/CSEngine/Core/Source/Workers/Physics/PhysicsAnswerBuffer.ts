// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSBufferPool } from "../Common/BufferPool";
import { QUERY_RESULT_STRIDE } from "../Protocol/PhysicsCommandBuffer";

/** Answers copied out of the batch, in a buffer the caller returns. */
export interface FPhysicsAnswerCopy {
	count: number;
	results: Float64Array<ArrayBuffer>;
}

/**
 * Query answers for the batch being applied. PhysicsWorld runs each
 * query and decides when these answers go back.
 */
export class CSPhysicsAnswerBuffer {
	private _answers = new Float64Array( 16 * QUERY_RESULT_STRIDE );

	private _count = 0;

	/** Answer buffers the game logic read and gave back. */
	private readonly _pool = new CSBufferPool( 8, 1024 );

	/** A new batch drops answers that were not sent. */
	public Reset(): void {
		this._count = 0;
	}

	/**
	 * Room for one more answer, zeroed, with its query id. The start
	 * index is returned. Storage may grow; read Data afterwards.
	 */
	public Begin( queryId: number ): number {
		const at = this._count * QUERY_RESULT_STRIDE;

		if ( at + QUERY_RESULT_STRIDE > this._answers.length ) {
			const grown = new Float64Array( this._answers.length * 2 );

			grown.set( this._answers );
			this._answers = grown;
		}
		this._answers.fill( 0, at, at + QUERY_RESULT_STRIDE );
		this._answers[at] = queryId;
		this._count++;
		return at;
	}

	/** The live storage. Valid until the next Begin that grows it. */
	public get Data(): Float64Array {
		return this._answers;
	}

	/**
	 * The answers so far, copied into a pooled buffer. Null when none
	 * were asked. The count is cleared after a copy.
	 */
	public Take(): FPhysicsAnswerCopy | null {
		const count = this._count;

		if ( count === 0 ) {
			return null;
		}
		const results = new Float64Array<ArrayBuffer>(
			this._pool.Take( count * QUERY_RESULT_STRIDE * 8 ),
		);

		for ( let k = 0; k < count * QUERY_RESULT_STRIDE; k++ ) {
			results[k] = this._answers[k]!;
		}
		this._count = 0;
		return { count, results };
	}

	public Return( buffers: readonly ArrayBuffer[] ): void {
		this._pool.ReturnAll( buffers );
	}
}

/** @deprecated Use FPhysicsAnswerCopy. */
export type { FPhysicsAnswerCopy as PhysicsAnswerCopy };

/** @deprecated Use CSPhysicsAnswerBuffer. */
export { CSPhysicsAnswerBuffer as PhysicsAnswerBuffer };
