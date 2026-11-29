// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	DYNAMIC_EDIT_FLOATS, MAX_DYNAMIC_EDITS, ESdfDynamicFlags,
	type CSSdfDynamicEdits,
} from "../Edits/SdfDynamicEdits";
import type { FSdfAppliedState } from "./SdfProtocol";

const HistoryCapacity = 32;

/** Discrete collider samples, never interpolated toward an authored target. */
export class CSSdfDynamicHistory {
	private _epoch = 0;

	private readonly _entries: Array<{
		Step: number; State: FSdfAppliedState | null;
	}> = [];

	public Clear(): void {
		this._epoch = 0;
		this._entries.length = 0;
	}

	public Record(
		step: number, epoch: number, state: FSdfAppliedState | null,
		sceneEpoch: number,
	): boolean {
		if ( !Number.isSafeInteger( step ) || step < 0
			|| !Number.isSafeInteger( epoch ) || epoch <= 0
			|| ( state && ( state.Epoch !== sceneEpoch
				|| state.Ids.length > MAX_DYNAMIC_EDITS
				|| state.Data.length !== state.Ids.length
					* DYNAMIC_EDIT_FLOATS ) ) ) {
			return false;
		}
		if ( state ) {
			let previous = 0;

			for ( const id of state.Ids ) {
				if ( id <= previous ) {
					return false;
				}
				previous = id;
			}
		}
		if ( epoch < this._epoch || ( epoch === this._epoch
			&& step <= this._entries.at( -1 )!.Step ) ) {
			return false;
		}
		if ( epoch !== this._epoch ) {
			this.Clear();
			this._epoch = epoch;
		}
		this._entries.push( {
			Step: step,
			State: state ? {
				Epoch: state.Epoch, Version: state.Version,
				Ids: state.Ids.slice(), Data: state.Data.slice(),
			} : null,
		} );
		if ( this._entries.length > HistoryCapacity ) {
			this._entries.shift();
		}
		return true;
	}

	public At( epoch: number, step: number | null ): FSdfAppliedState | null {
		if ( epoch !== this._epoch
			|| step === null
			|| !Number.isFinite( step ) ) {
			return null;
		}
		for ( let i = this._entries.length - 1; i >= 0; i-- ) {
			const entry = this._entries[i]!;

			if ( entry.Step <= step ) {
				return entry.State;
			}
		}
		return null;
	}
}

/**
 * Stable IDs preserve creation order, including colliders removed by scripts.
 */
export function PackAppliedDynamic(
	authored: CSSdfDynamicEdits, state: FSdfAppliedState | null,
): Float32Array {
	const count = state?.Ids.length ?? 0;
	const packed = new Float32Array( MAX_DYNAMIC_EDITS * DYNAMIC_EDIT_FLOATS );
	let visualBudget = MAX_DYNAMIC_EDITS - count;
	let a = 0,
		s = 0,
		written = 0;

	while ( a < authored.Count || s < count ) {
		const edit = authored.Edits[a];
		const authorId = edit?.Id ?? Infinity;
		const sampleId = s < count ? state!.Ids[s]! : Infinity;

		if ( sampleId <= authorId ) {
			packed.set( state!.Data.subarray(
				s * DYNAMIC_EDIT_FLOATS, ( s + 1 ) * DYNAMIC_EDIT_FLOATS,
			), written++ * DYNAMIC_EDIT_FLOATS );
			s++;
			if ( sampleId === authorId ) {
				a++;
			}
		} else {
			if ( ( edit!.Flags & ESdfDynamicFlags.Physics ) === 0
				&& visualBudget > 0 ) {
				packed.set( authored.Data.subarray(
					a * DYNAMIC_EDIT_FLOATS, ( a + 1 ) * DYNAMIC_EDIT_FLOATS,
				), written++ * DYNAMIC_EDIT_FLOATS );
				visualBudget--;
			}
			a++;
		}
	}
	return packed.subarray( 0, written * DYNAMIC_EDIT_FLOATS );
}

/** @deprecated Use CSSdfDynamicHistory. */
export { CSSdfDynamicHistory as SdfDynamicHistory };
