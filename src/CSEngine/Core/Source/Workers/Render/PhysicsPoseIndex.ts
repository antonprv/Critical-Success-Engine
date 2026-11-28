// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysicsRenderPoseStride as Stride,
	type FPhysicsRenderSnapshot,
} from "../Protocol/PhysicsRenderProtocol";

/** One reusable slot index per owned snapshot, never a lookup by entity id. */
export class CSPhysicsPoseIndex {
	private _poses: Float64Array | null = null;

	/** Offset + 1; zero is absent, -1 is an ambiguous duplicate slot. */
	private _offsets = new Int32Array( 0 );

	public get Bytes(): number {
		return this._offsets.byteLength;
	}

	public get Data(): Float64Array | null {
		return this._poses;
	}

	public Update( snapshot: FPhysicsRenderSnapshot ): void {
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

	public Offset( slot: number ): number {
		return ( this._offsets[slot] ?? 0 ) - 1;
	}
}

/** @deprecated Use CSPhysicsPoseIndex. */
export { CSPhysicsPoseIndex as PhysicsPoseIndex };
