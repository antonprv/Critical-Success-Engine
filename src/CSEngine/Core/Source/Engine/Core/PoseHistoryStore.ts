// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../Math/Quat";

/** Enough for the two poses around a frame and a burst of physics steps. */
const HistoryLength = 4;

/** [step, x, y, z, qx, qy, qz, qw] per entry. */
const EntryStride = 8;
const SlotStride = HistoryLength * EntryStride;

/**
 * Physics pose histories in one array, independent of entities and workers.
 * Only physics-driven transforms take slots; static entities take no space.
 * A renderer can use the same interpolation over its own incoming snapshots.
 */
export class CSPoseHistoryStore {
	private _poses = new Float64Array( 0 );

	private _counts = new Uint8Array( 0 );

	private readonly _free: number[] = [];

	private _next = 0;

	public get Capacity(): number {
		return this._counts.length;
	}

	/** A live history slot, initially empty. */
	public Take(): number {
		const slot = this._free.length > 0 ? this._free.pop()! : this._next++;

		if ( slot >= this._counts.length ) {
			const capacity = Math.max( 1, this._counts.length * 2 );
			const poses = new Float64Array( capacity * SlotStride );
			const counts = new Uint8Array( capacity );

			poses.set( this._poses );
			counts.set( this._counts );
			this._poses = poses;
			this._counts = counts;
		}
		this._counts[slot] = 0;
		return slot;
	}

	/** Give a live slot back once; references must detach before reuse. */
	public Release( slot: number ): void {
		this.Clear( slot );
		this._free.push( slot );
	}

	public Clear( slot: number ): void {
		this._counts[slot] = 0;
	}

	public LastStep( slot: number ): number {
		const count = this._counts[slot]!;

		return count > 0
			? this._poses[slot * SlotStride + ( count - 1 ) * EntryStride]!
			: -1;
	}

	/** Same step replaces the newest; full histories drop only their oldest. */
	public Remember(
		slot: number, step: number,
		x: number, y: number, z: number,
		qx: number, qy: number, qz: number, qw: number,
	): void {
		const h = this._poses;
		const base = slot * SlotStride;
		let count = this._counts[slot]!;

		if ( count > 0 && h[base + ( count - 1 ) * EntryStride] === step ) {
			count--;
		} else if ( count === HistoryLength ) {
			h.copyWithin( base, base + EntryStride, base + SlotStride );
			count--;
		}
		const at = base + count * EntryStride;

		h[at] = step;
		h[at + 1] = x;
		h[at + 2] = y;
		h[at + 3] = z;
		h[at + 4] = qx;
		h[at + 5] = qy;
		h[at + 6] = qz;
		h[at + 7] = qw;
		this._counts[slot] = count + 1;
	}

	/** Empty: false; otherwise clamps or interpolates in place. */
	public WriteInterpolated(
		slot: number, at: number, out: Float64Array, offset: number,
	): boolean {
		const count = this._counts[slot]!;

		if ( count === 0 ) {
			return false;
		}
		const h = this._poses;
		const base = slot * SlotStride;
		let i = count - 1;

		while ( i > 0 && h[base + i * EntryStride]! > at ) {
			i--;
		}
		const a = base + i * EntryStride;

		if ( i === count - 1 || h[a]! >= at ) {
			for ( let k = 1; k < EntryStride; k++ ) {
				out[offset + k - 1] = h[a + k]!;
			}
			return true;
		}
		const b = a + EntryStride;
		const t = ( at - h[a]! ) / ( h[b]! - h[a]! );

		for ( let k = 1; k <= 3; k++ ) {
			out[offset + k - 1] = h[a + k]! + ( h[b + k]! - h[a + k]! ) * t;
		}
		FQuat.NlerpInto( h, a + 4, b + 4, t, out, offset + 3 );
		return true;
	}

	/** A destroyed entity's retained Transform keeps its history of its own. */
	public Clone( slot: number ): CSPoseHistoryStore {
		const own = new CSPoseHistoryStore();

		own.Take();
		own._counts[0] = this._counts[slot]!;
		const base = slot * SlotStride;

		for ( let k = 0; k < SlotStride; k++ ) {
			own._poses[k] = this._poses[base + k]!;
		}
		return own;
	}
}

/** @deprecated Use CSPoseHistoryStore. */
export { CSPoseHistoryStore as PoseHistoryStore };
