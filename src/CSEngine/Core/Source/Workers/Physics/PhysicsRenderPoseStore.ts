// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { PhysicsRenderPoseStride } from "../Protocol/PhysicsRenderProtocol";

/** Complete dynamic poses, including bodies omitted from sleeping snapshots. */
export class CSPhysicsRenderPoseStore {
	public Data = new Float64Array( 0 );

	public Count = 0;

	public Clear(): void {
		this.Count = 0;
	}

	public Add(
		slot: number, entityId: number, version: number,
		pose: ArrayLike<number>,
	): number {
		const index = this.Count++;
		const at = index * PhysicsRenderPoseStride;

		if ( at + PhysicsRenderPoseStride > this.Data.length ) {
			const grown = new Float64Array(
				Math.max( 16 * PhysicsRenderPoseStride, this.Data.length * 2 ),
			);

			grown.set( this.Data );
			this.Data = grown;
		}
		this.Bind( index, slot, version );
		this.Data[at + 1] = entityId;
		this.WritePose( index, pose, 0 );
		return index;
	}

	public Bind( index: number, slot: number, version: number ): void {
		const at = index * PhysicsRenderPoseStride;

		this.Data[at] = slot;
		this.Data[at + 2] = version;
	}

	public WritePose(
		index: number, pose: ArrayLike<number>, offset: number,
	): void {
		const at = index * PhysicsRenderPoseStride + 3;

		for ( let k = 0; k < 7; k++ ) {
			this.Data[at + k] = pose[offset + k]!;
		}
	}

	/** Swap removal; returns the moved entity id, or -1 if none moved. */
	public Remove( index: number ): number {
		const last = --this.Count;

		if ( index === last ) {
			return -1;
		}
		const at = index * PhysicsRenderPoseStride;
		const from = last * PhysicsRenderPoseStride;

		this.Data.copyWithin( at, from, from + PhysicsRenderPoseStride );
		return this.Data[at + 1]!;
	}
}

/** @deprecated Use CSPhysicsRenderPoseStore. */
export { CSPhysicsRenderPoseStore as PhysicsRenderPoseStore };
