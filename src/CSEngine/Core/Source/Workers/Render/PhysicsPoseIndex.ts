// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Quat } from "../../Engine/Math/Quat";
import {
	PhysicsRenderPoseStride as Stride,
	type PhysicsRenderSnapshot,
} from "../Protocol/PhysicsRenderProtocol";

/** One reusable slot index per owned snapshot, never a lookup by entity id. */
export class PhysicsPoseIndex {
	private _poses: Float64Array | null = null;

	/** Offset + 1; zero is absent, -1 is an ambiguous duplicate slot. */
	private _offsets = new Int32Array( 0 );

	private readonly _rotations = new Float64Array( 8 );

	public get Bytes(): number {
		return this._offsets.byteLength + this._rotations.byteLength;
	}

	public Update( snapshot: PhysicsRenderSnapshot ): void {
		this.Clear();
		if ( snapshot.Format !== "render-poses" ) {
			return;
		}
		const poses = new Float64Array(
			snapshot.Buffer, 0, snapshot.BodyCount * Stride,
		);

		this._poses = poses;
		let capacity = this._offsets.length;

		for ( let at = 0; at < poses.length; at += Stride ) {
			capacity = Math.max( capacity, poses[at]! + 1 );
		}
		if ( capacity > this._offsets.length ) {
			this._offsets = new Int32Array(
				Math.max( capacity, this._offsets.length * 2 ),
			);
		}
		for ( let at = 0; at < poses.length; at += Stride ) {
			const slot = poses[at]!;

			if ( slot >= 0 ) {
				this._offsets[slot] = this._offsets[slot] === 0
					? at + 1 : -1;
			}
		}
	}

	/**
	 * Drop the transferred view before its buffer is returned; reuse indices.
	 */
	public Clear(): void {
		this._poses = null;
		this._offsets.fill( 0 );
	}

	private Offset( slot: number, id: number, version: number ): number {
		const at = ( this._offsets[slot] ?? 0 ) - 1;

		return at >= 0 && this._poses![at + 1] === id
			&& this._poses![at + 2] === version ? at : -1;
	}

	/**
	 * Both endpoints must name this incarnation of the body. Failure leaves
	 * out untouched. The caller owns time coverage and mesh authorization.
	 */
	public WriteInterpolated(
		next: PhysicsPoseIndex,
		slot: number, id: number, version: number, alpha: number,
		out: Float64Array, offset: number,
	): boolean {
		const from = this.Offset( slot, id, version );
		const to = next.Offset( slot, id, version );

		if ( from < 0 || to < 0 ) {
			return false;
		}
		const a = this._poses!;
		const b = next._poses!;

		if ( this === next ) {
			for ( let k = 0; k < 7; k++ ) {
				out[offset + k] = a[from + 3 + k]!;
			}
			return true;
		}
		for ( let k = 0; k < 3; k++ ) {
			out[offset + k] = a[from + 3 + k]!
				+ ( b[to + 3 + k]! - a[from + 3 + k]! ) * alpha;
		}
		// NlerpInto reads one array. This fixed scratch belongs to the index,
		// not to the frame; no view, pose object, or quaternion is allocated.
		for ( let k = 0; k < 4; k++ ) {
			this._rotations[k] = a[from + 6 + k]!;
			this._rotations[k + 4] = b[to + 6 + k]!;
		}
		Quat.NlerpInto( this._rotations, 0, 4, alpha, out, offset + 3 );
		return true;
	}
}
