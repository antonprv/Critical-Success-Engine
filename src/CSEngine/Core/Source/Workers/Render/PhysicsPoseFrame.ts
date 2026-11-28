// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../../Engine/Math/Quat";
import { WriteBlenderPose, WriteLegacyPose } from "../../Engine/Math/WorldBasis";
import type { CSPhysicsPoseIndex } from "./PhysicsPoseIndex";

/**
 * A reused reader, valid only until this lease is prepared again or released.
 */
export class CSPhysicsPoseFrame {
	private _a: CSPhysicsPoseIndex | null = null;

	private _b: CSPhysicsPoseIndex | null = null;

	private _blender = false;

	private _outputBlender = false;

	/** epoch, logical time, raw time, first step, last step, alpha. */
	private readonly _time = new Float64Array( 6 );

	private readonly _rotations = new Float64Array( 8 );

	private readonly _binding = new Float64Array( 6 );

	public get Bytes(): number {
		return this._time.byteLength + this._rotations.byteLength
			+ this._binding.byteLength;
	}

	public Set(
		a: CSPhysicsPoseIndex, b: CSPhysicsPoseIndex, epoch: number,
		logical: number, raw: number, first: number, last: number,
		basis?: "blender",
		outputBlender = false,
	): void {
		this._a = a;
		this._b = b;
		this._blender = basis === "blender";
		this._outputBlender = outputBlender;
		this._time[0] = epoch;
		this._time[1] = logical;
		this._time[2] = raw;
		this._time[3] = first;
		this._time[4] = last;
		this._time[5] = raw - first;
	}

	public Clear(): void {
		this._a = null;
		this._b = null;
	}

	/** The low-level single-body API; the renderer uses WriteBoundPose. */
	public WritePose(
		slot: number, id: number, version: number, firstRaw: number,
		out: Float64Array, offset: number,
	): boolean {
		this._binding[0] = id;
		this._binding[1] = version;
		this._binding[2] = this._time[0]!;
		this._binding[3] = firstRaw;
		this._binding[4] = this._time[1]!;
		this._binding[5] = 1;
		return this.WriteBoundPose( slot, id, this._binding, 0, out, offset );
	}

	/**
	 * Only integer indices and array references cross the per-body call. Time,
	 * version and other doubles stay inside, avoiding boxed-number arguments.
	 * Records: entity id, version, epoch, first raw/logical step, enabled.
	 * The caller still checks that this slot owns a ready mesh of id.
	 */
	public WriteBoundPose(
		slot: number, id: number, records: Float64Array, at: number,
		out: Float64Array, offset: number,
	): boolean {
		const a = this._a?.Data;
		const b = this._b?.Data;
		const time = this._time;

		if ( !a || !b || records[at] !== id || records[at + 5] !== 1
			|| records[at + 2] !== time[0]
			|| !( time[1]! >= records[at + 4]!
				&& time[3]! >= records[at + 3]!
				&& time[4]! >= records[at + 3]! ) ) {
			return false;
		}
		const from = this._a!.Offset( slot );
		const to = this._b!.Offset( slot );
		const version = records[at + 1]!;

		if ( from < 0 || to < 0 || a[from + 1] !== id || b[to + 1] !== id
			|| a[from + 2] !== version || b[to + 2] !== version ) {
			return false;
		}
		// Complete sleeping poses need no normalization or interpolation.
		if ( this._a === this._b
			|| ( a[from + 3] === b[to + 3] && a[from + 4] === b[to + 4]
				&& a[from + 5] === b[to + 5] && a[from + 6] === b[to + 6]
				&& a[from + 7] === b[to + 7] && a[from + 8] === b[to + 8]
				&& a[from + 9] === b[to + 9] ) ) {
			for ( let k = 0; k < 7; k++ ) {
				out[offset + k] = a[from + 3 + k]!;
			}
			this.ConvertPoseInternal( out, offset );
			return true;
		}
		const alpha = time[5]!;

		for ( let k = 0; k < 3; k++ ) {
			out[offset + k] = a[from + 3 + k]!
				+ ( b[to + 3 + k]! - a[from + 3 + k]! ) * alpha;
		}
		for ( let k = 0; k < 4; k++ ) {
			this._rotations[k] = a[from + 6 + k]!;
			this._rotations[k + 4] = b[to + 6 + k]!;
		}
		FQuat.NlerpInto( this._rotations, 0, 4, alpha, out, offset + 3 );
		this.ConvertPoseInternal( out, offset );
		return true;
	}

	private ConvertPoseInternal( out: Float64Array, offset: number ): void {
		if ( this._blender !== this._outputBlender ) {
			const convert = this._outputBlender ? WriteBlenderPose : WriteLegacyPose;
			convert( out, offset, out, offset );
		}
	}
}

/** @deprecated Use CSPhysicsPoseFrame. */
export { CSPhysicsPoseFrame as PhysicsPoseFrame };
