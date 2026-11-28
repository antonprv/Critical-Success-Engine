// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTaskCompletionSource, type CSTask } from "@cse/task";
import type { EPhysQueryType } from "../../Workers/Common/CommonEnums";
import type {
	FPhysicsQueryResult,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import {
	QUERY_RESULT_STRIDE,
} from "../../Workers/Protocol/PhysicsCommandBuffer";
import {
	ReadPhysicsQueryAnswer, ReadSweepHit, type FPhysicsSweepHit,
} from "./PhysicsQueryAnswers";

interface FPendingQuery {
	type: EPhysQueryType;
	legacy: boolean;
	source: CSTaskCompletionSource<FPhysicsQueryResult>;
}

/** Tracks query IDs across world resets and matches answers to callers. */
export class CSPhysicsPendingQueries {
	private _nextQueryId = 1;

	private readonly _queries = new Map<number, FPendingQuery>();

	/**
	 * The sweeps awaiting their answers (SweepSphereInto): ids and objects in
	 * kept slots, `_sweepCount` of them - a Map's delete re-made its table
	 * every answer (a few are ever in flight: found by a scan).
	 */
	private readonly _sweepIds: number[] = [];

	private readonly _sweepHits: ( FPhysicsSweepHit | null )[] = [];

	private _sweepCount = 0;

	/** The sweep awaiting this answer, taken out of the slots (or null). */
	private TakeSweepInternal( queryId: number ): FPhysicsSweepHit | null {
		const ids = this._sweepIds;
		const hits = this._sweepHits;

		for ( let i = 0; i < this._sweepCount; i++ ) {
			if ( ids[i] === queryId ) {
				const hit = hits[i]!;
				const last = --this._sweepCount;

				ids[i] = ids[last]!;
				hits[i] = hits[last]!;
				hits[last] = null;
				return hit;
			}
		}
		return null;
	}

	/** A query id, its answer awaited through a task. */
	public Ask<T extends FPhysicsQueryResult>(
		type: EPhysQueryType,
		legacy = false,
	): [number, CSTask<T>] {
		const queryId = this._nextQueryId++;
		const source = new CSTaskCompletionSource<FPhysicsQueryResult>();

		this._queries.set( queryId, { type, source, legacy } );
		return [queryId, source.Task as unknown as CSTask<T>];
	}

	public BeginSweep( into: FPhysicsSweepHit ): number {
		const queryId = this._nextQueryId++;

		into.Pending = true;
		this._sweepIds[this._sweepCount] = queryId;
		this._sweepHits[this._sweepCount++] = into;
		return queryId;
	}

	public Reset(): void {
		this._queries.clear();
		// the old world's sweeps get no answer: none hit
		for ( let i = 0; i < this._sweepCount; i++ ) {
			this._sweepHits[i]!.Pending = false;
			this._sweepHits[i]!.Hit = false;
			this._sweepHits[i] = null;
		}
		this._sweepCount = 0;
	}

	/** The answers to queries: QUERY_RESULT_STRIDE doubles each. */
	public ApplyAnswers( r: Float64Array, count: number ): void {
		for ( let i = 0; i < count; i++ ) {
			const a = i * QUERY_RESULT_STRIDE;
			const queryId = r[a]!;
			const into = this.TakeSweepInternal( queryId );

			if ( into ) {
				ReadSweepHit( into, r, a );
				continue;
			}
			const query = this._queries.get( queryId );

			if ( !query ) {
				continue;
			}
			this._queries.delete( queryId );
			query.source.TrySetResult(
				ReadPhysicsQueryAnswer( query.type, r, a, query.legacy ),
			);
		}
	}
}

/** @deprecated Use CSPhysicsPendingQueries. */
export { CSPhysicsPendingQueries as PhysicsPendingQueries };
