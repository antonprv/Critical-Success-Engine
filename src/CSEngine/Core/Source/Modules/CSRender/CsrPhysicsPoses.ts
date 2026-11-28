// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysicsBindingStride,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	CSPhysicsPoseBindings,
} from "../../Workers/Render/PhysicsPoseBindings";
import type {
	CSPhysicsSnapshotWindow,
} from "../../Workers/Render/PhysicsSnapshotWindow";

/** Tracks direct physics samples and the logic poses they replace. */
export class CsrPhysicsPoses {
	public constructor(
		private readonly _directPhysics: boolean,
		private readonly _blenderPoses: boolean,
		private readonly _idBySlot: readonly number[],
		private readonly _hasPhysicsMesh: (
			slot: number, id: number | undefined,
		) => boolean,
		private readonly _setPose: (
			slot: number, pose: Float64Array, offset: number,
		) => void,
	) {
	}

	private readonly _physicsBindings = new CSPhysicsPoseBindings();

	private _logicPoses = new Float64Array( 0 );

	private _direct = new Uint8Array( 0 );

	private readonly _sampledPose = new Float64Array( 7 );

	private _directCount = 0;

	private _applied = 0;

	private _restored = 0;

	public BindPhysicsPoses( records: Float64Array, count: number ): void {
		for ( let i = 0; i < count; i++ ) {
			this.RestoreLogicPoseInternal( records[i * PhysicsBindingStride]! );
		}
		this._physicsBindings.Update( records, count );
	}

	/** Only the diagnostic direct channel retains a separate fallback pose. */
	public SeedLogicPose(
		slot: number, pose: ArrayLike<number>, offset: number,
	): void {
		if ( !this._directPhysics ) {
			return;
		}
		if ( slot >= this._direct.length ) {
			const capacity = Math.max( slot + 1, this._direct.length * 2, 64 );
			const poses = new Float64Array( capacity * 7 );
			const direct = new Uint8Array( capacity );

			poses.set( this._logicPoses );
			direct.set( this._direct );
			this._logicPoses = poses;
			this._direct = direct;
		}
		for ( let k = 0; k < 7; k++ ) {
			this._logicPoses[slot * 7 + k] = pose[offset + k]!;
		}
	}

	private RestoreLogicPoseInternal( slot: number ): void {
		if ( this._direct[slot] === 1 ) {
			this._setPose( slot, this._logicPoses, slot * 7 );
			this._direct[slot] = 0;
			this._directCount--;
			this._restored++;
		}
	}

	/** Called after fallback deltas and before releasing this frame's lease. */
	public ApplyPhysicsPoses(
		snapshots: CSPhysicsSnapshotWindow, frameId: number, epoch: number,
		logicalStep: number, rawStep: number,
	): void {
		if ( !this._directPhysics ) {
			return;
		}
		const bindings = this._physicsBindings;
		const slots = bindings.Slots;
		const records = bindings.Records;
		const poses = snapshots.PreparePoses(
			frameId, epoch, logicalStep, rawStep, this._blenderPoses,
		);
		let applied = 0;

		for ( let i = 0; i < bindings.Count; i++ ) {
			const slot = slots[i]!;
			const id = this._idBySlot[slot]!;

			if ( poses
				&& this._hasPhysicsMesh( slot, id )
				&& poses.WriteBoundPose(
					slot, id, records, slot * ( PhysicsBindingStride - 1 ),
					this._sampledPose, 0,
				) ) {
				this._setPose( slot, this._sampledPose, 0 );
				if ( this._direct[slot] === 0 ) {
					this._direct[slot] = 1;
					this._directCount++;
				}
				applied++;
			} else {
				this.RestoreLogicPoseInternal( slot );
			}
		}
		this._applied += applied;
	}

	/**
	 * Neither a loading model nor a recycled slot can receive a direct pose.
	 */
	public CanUsePhysicsPose(
		slot: number, id: number, version: number, epoch: number,
		logicalStep: number, rawStep: number,
	): boolean {
		return this._hasPhysicsMesh( slot, id )
			&& this._physicsBindings.CanSample(
				slot, id, version, epoch, logicalStep, rawStep,
			);
	}

	/** Diagnostic query only, never a per-frame scan. */
	public get PhysicsPoseResources(): Record<string, number> {
		let confirmed = 0;
		let ready = 0;

		for ( let slot = 0; slot < this._idBySlot.length; slot++ ) {
			if ( this._physicsBindings.IsConfirmed( slot ) ) {
				confirmed++;
				if ( this._hasPhysicsMesh(
					slot,
					this._physicsBindings.EntityId( slot ),
				) ) {
					ready++;
				}
			}
		}
		return {
			"PhysicsBindings.confirmed": confirmed,
			"PhysicsBindings.ready": ready,
			"PhysicsPoses.active": this._directCount,
			"PhysicsPoses.applied": this._applied,
			"PhysicsPoses.restored": this._restored,
		};
	}

	public RememberFallback(
		slot: number, view: Float64Array, offset: number,
	): void {
		const at = slot * 7;

		for ( let k = 0; k < 7; k++ ) {
			this._logicPoses[at + k] = view[offset + k]!;
		}
	}

	public HasDirect( slot: number ): boolean {
		return this._direct[slot] === 1;
	}

	public RemoveSlot( slot: number ): void {
		if ( this.HasDirect( slot ) ) {
			this._direct[slot] = 0;
			this._directCount--;
		}
	}

	public Clear(): void {
		this._physicsBindings.Clear();
		this._direct.fill( 0 );
		this._directCount = 0;
	}
}
