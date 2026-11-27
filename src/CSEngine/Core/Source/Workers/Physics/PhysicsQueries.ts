// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysQueryType, EPhysState } from "../Common/CommonEnums";
import type {
	FPhysicsToGameLogicMessage,
} from "../Protocol/PhysicsGameLogicProtocol";
import { CSPhysicsAnswerBuffer } from "./PhysicsAnswerBuffer";
import { RotateBasis } from "./PhysicsBasis";
import type { IPhysicsBridgeExports } from "./PhysicsBridgeContract";

/** Runs bridge queries and packages their answers for the command batch. */
export class CSPhysicsQueries {
	private readonly _queryAnswers = new CSPhysicsAnswerBuffer();

	public constructor(
		private readonly _bridge: IPhysicsBridgeExports,
		private readonly _getMovableHandle: (
			entityId: number,
		) => number | undefined,
	) {
	}

	public Reset(): void {
		this._queryAnswers.Reset();
	}

	/** The answers to the queries so far, in one message. */
	public SendAnswers(
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		const taken = this._queryAnswers.Take();

		if ( !taken ) {
			return;
		}
		reply( {
			state: EPhysState.QueryResult,
			count: taken.count,
			results: taken.results,
			buffers: null,
		} );
	}

	/**
	 * A query of a batch (its fields at `at`: id, type, then the type's),
	 * answered into the batch's answers (QUERY_RESULT_STRIDE doubles each).
	 */
	public RunQuery(
		d: Float64Array,
		at: number,
		zUp: boolean,
		legacyGameCoordinates: boolean,
	): void {
		const answer = this._queryAnswers.Begin( d[at]! );
		const answers = this._queryAnswers.Data;
		const q = at + 2;

		switch ( d[at + 1] as EPhysQueryType ) {
			case EPhysQueryType.SweepSphere: {
				const exclude = Number.isNaN( d[q + 10] )
					? 0
					: this._getMovableHandle( d[q + 10]! ) ?? 0;
				this._bridge.SweepSphereCast(
					d[q]!, d[q + 1]!, d[q + 2]!, d[q + 3]!, d[q + 4]!,
					d[q + 5]!,
					d[q + 6]!, d[q + 7]!, d[q + 8]! | 0, d[q + 9]! | 0, exclude,
				);
				const r = this._bridge.QueryResult();

				// [hit, position, point, normal, distance, hitEntityId]
				for ( let k = 0; k < 12; k++ ) {
					answers[answer + 1 + k] = r[k]!;
				}
				break;
			}
			case EPhysQueryType.SweepProjectile: {
				const self = this._getMovableHandle( d[q]! );

				if ( self === undefined ) {
					// no hit: where it is, the normal up
					answers[answer + 2] = d[q + 1]!;
					answers[answer + 3] = d[q + 2]!;
					answers[answer + 4] = d[q + 3]!;
					answers[answer + ( zUp ? 10 : 9 )] = 1;
					break;
				}
				this._bridge.SweepProjectile(
					self, d[q + 1]!, d[q + 2]!, d[q + 3]!, d[q + 4]!,
					d[q + 5]!, d[q + 6]!, d[q + 7]!, d[q + 8]!, d[q + 9]! | 0,
					d[q + 10]! | 0,
				);
				const r = this._bridge.QueryResult();

				// [hit, position, point, normal, hitEntityId]
				for ( let k = 0; k < 10; k++ ) {
					answers[answer + 1 + k] = r[k]!;
				}
				answers[answer + 12] = r[10]!;
				break;
			}
			case EPhysQueryType.AwakeState: {
				const body = this._getMovableHandle( d[q]! );

				answers[answer + 1] = body !== undefined
					&& this._bridge.GetAwakeState( body )
					? 1
					: 0;
				break;
			}
		}
		if ( legacyGameCoordinates && d[at + 1] !== EPhysQueryType.AwakeState ) {
			for ( const offset of [2, 5, 8] ) {
				RotateBasis( answers, answer + offset, false );
			}
		}
	}

	/** Answer buffers back from the game logic, for the next ones. */
	public ReturnAnswerBuffers( buffers: readonly ArrayBuffer[] ): void {
		this._queryAnswers.Return( buffers );
	}
}

/** @deprecated Use CSPhysicsQueries. */
export { CSPhysicsQueries as PhysicsQueries };
