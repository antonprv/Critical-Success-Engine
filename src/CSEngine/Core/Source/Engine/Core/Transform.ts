// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../Math/Quat";
import { FVec3 } from "../Math/Vec3";
import { WriteLegacyPose } from "../Math/WorldBasis";
import { CSPoseHistoryStore } from "./PoseHistoryStore";
import {
	PoseStride,
	CSTransformQuaternionProxy,
	CSTransformVectorProxy,
	type CSTransformStore,
} from "./TransformStore";

/**
 * Shared state for coordinate views of one pose; histories always use Blender.
 */
interface FTransformState {
	Slot: number;
	Arrays: { Poses: Float64Array; };
	Previous: { Poses: Float64Array; };
	History: CSPoseHistoryStore | null;
	HistorySlot: number;
	PhysicsDriven: boolean;
	Views: CSTransform[];
}

/**
 * World-space transform in Blender axes (+X right, +Y forward, +Z up).
 * Physics-driven entities keep the
 * last few steps' poses, each with its step, and `WriteInterpolated` draws
 * the pose at a step time between them: steps that come late or several at
 * once (the physics worker catches up in bursts) don't show on screen.
 */
export class CSTransform {
	/** In the world's store (a view of its numbers), or a Vec3 of its own. */
	public readonly Position: FVec3;

	public readonly Rotation: FQuat;

	/** Its numbers' place in the world's store (-1: none, its own numbers). */
	public get Slot(): number {
		return this._state.Slot;
	}

	private readonly _state: FTransformState;

	/**
	 * store: the world's - the pose lives in its dense arrays (a slot taken
	 * here, given back by Release); without, the pose is the transform's own.
	 */
	public constructor(
		private readonly _store: CSTransformStore | null = null,
		public readonly Basis: "blender" | "legacy" = "blender",
		/** @internal Shared only by InBasis; not a second pose allocation. */
		shared?: FTransformState,
	) {
		const slot = shared ? shared.Slot : _store?.Take() ?? -1;
		const identity = (): { Poses: Float64Array; } => ( {
			Poses: Float64Array.of( 0, 0, 0, 0, 0, 0, 1 ),
		} );

		this._state = shared ?? {
			Slot: slot, Arrays: _store ?? identity(), Previous: identity(),
			History: null, HistorySlot: -1, PhysicsDriven: false, Views: [],
		};
		const at = slot >= 0 ? slot * PoseStride : 0;
		const legacy = Basis === "legacy";

		this.Position = new CSTransformVectorProxy( this._state.Arrays, at, legacy );
		this.Rotation = new CSTransformQuaternionProxy( this._state.Arrays, at + 3, legacy );
		this.PreviousPosition = new CSTransformVectorProxy(
			this._state.Previous,
			0,
			legacy,
		);
		this.PreviousRotation = new CSTransformQuaternionProxy(
			this._state.Previous,
			3,
			legacy,
		);
		this._state.Views.push( this );
	}

	/** A cached coordinate view of the same pose, history and lifetime. */
	public InBasis( basis: "blender" | "legacy" ): CSTransform {
		return this._state.Views.find( ( view ) => view.Basis === basis )
			?? new CSTransform( this._store, basis, this._state );
	}

	/**
	 * The entity is gone: its slot back to the store; the pose stays readable
	 * (and writable) as its own numbers.
	 */
	public Release(): void {
		if ( this._state.Slot < 0 ) {
			return;
		}
		const at = this._state.Slot * PoseStride;

		this._state.Arrays = {
			Poses: this._state.Arrays.Poses.slice( at, at + PoseStride ),
		};
		for ( const view of this._state.Views ) {
			( view.Position as CSTransformVectorProxy ).Rebind( this._state.Arrays, 0 );
			( view.Rotation as CSTransformQuaternionProxy ).Rebind( this._state.Arrays, 3 );
		}
		if ( this._state.History ) {
			const shared = this._state.History;
			const slot = this._state.HistorySlot;

			this._state.History = shared.Clone( slot );
			this._state.HistorySlot = 0;
			shared.Release( slot );
		}
		this._store!.Release( this._state.Slot );
		this._state.Slot = -1;
	}

	public readonly PreviousPosition: FVec3;

	public readonly PreviousRotation: FQuat;

	/**
	 * True once something (a physics body component) feeds this transform with
	 * PushPhysicsPose.
	 */
	public get IsPhysicsDriven(): boolean {
		return this._state.PhysicsDriven;
	}

	public set IsPhysicsDriven( driven: boolean ) {
		this._state.PhysicsDriven = driven;
		if ( this._state.Slot >= 0 ) {
			this._store!.SetInterpolated(
				this._state.Slot,
				driven && this._state.History !== null ? 1 : 0,
			);
		}
	}

	/**
	 * Drawn rotation is the script's, not the physics timeline's. A
	 * kinematic spinner sets this: the body still carries the rotation,
	 * and the mesh must show the same turn.
	 */
	public set DrawScriptRotation( enabled: boolean ) {
		if ( this._state.Slot >= 0 ) {
			this._store!.ScriptRotation[this._state.Slot] = enabled ? 1 : 0;
		}
	}


	/**
	 * The pose of a physics step (TimeInfo.PhysicsStepCount; by default the
	 * one after the last).
	 */
	public PushPhysicsPose(
		position: FVec3,
		rotation: FQuat,
		step = this.LastStepInternal() + 1,
	): void {
		this.PreviousPosition.CopyFrom( this.Position );
		this.PreviousRotation.CopyFrom( this.Rotation );
		// steps without a pose (it slept): it stood where it was until now
		if ( this._state.History && step - this.LastStepInternal() > 1 ) {
			this.RememberInternal( step - 1, this.Position, this.Rotation );
		}
		this.Position.CopyFrom( position );
		this.Rotation.CopyFrom( rotation );
		this.RememberInternal( step, position, rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * A kinematic body's target for a physics step (it is there at that step):
	 * kept like a physics pose, so it is drawn on the same timeline as the
	 * bodies the physics moves. The pose itself stays the scripts'.
	 */
	public PushTargetPose( step: number ): void {
		this.RememberInternal( step, this.Position, this.Rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * A completed simulated pose for drawing a script-driven body. The live
	 * Position/Rotation remain the script's next target, not feedback from
	 * an older physics step.
	 */
	public PushSimulatedPose(
		position: FVec3, rotation: FQuat, step: number,
	): void {
		this.RememberInternal( step, position, rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * Snap both poses to the same value (spawn / teleport) so no interpolation
	 * streak is drawn.
	 */
	public Teleport( position: FVec3, rotation?: FQuat ): void {
		this.Position.CopyFrom( position );
		this.PreviousPosition.CopyFrom( position );
		if ( rotation ) {
			this.Rotation.CopyFrom( rotation );
			this.PreviousRotation.CopyFrom( rotation );
		}
		// drawn where it is now, whatever the step
		if ( this._state.History ) {
			const step = this.LastStepInternal();

			this._state.History.Clear( this._state.HistorySlot );
			this.RememberInternal( step, this.Position, this.Rotation );
		}
	}

	/** Drawn from the physics poses kept (else: as it is). */
	public get Interpolates(): boolean {
		return this.IsPhysicsDriven && this._state.History !== null;
	}

	/**
	 * Pose to draw this frame: physics-driven, the pose at step time `at`
	 * (TimeInfo.RenderStep) between the two steps around it - the newest past
	 * them, the oldest before; else the pose as it is.
	 */
	public WriteInterpolated(
		at: number,
		out: Float64Array,
		offset: number,
	): void {
		if ( this.IsPhysicsDriven && this._state.History ) {
			this._state.History.WriteInterpolated(
				this._state.HistorySlot, at, out, offset,
			);
			if ( this.Basis === "legacy" ) {
				WriteLegacyPose( out, offset, out, offset );
			}
			this.WriteScriptRotationInternal( out, offset );
			return;
		}
		out[offset] = this.Position.X;
		out[offset + 1] = this.Position.Y;
		out[offset + 2] = this.Position.Z;
		out[offset + 3] = this.Rotation.X;
		out[offset + 4] = this.Rotation.Y;
		out[offset + 5] = this.Rotation.Z;
		out[offset + 6] = this.Rotation.W;
	}

	/** Overlay the live script rotation when this body asked for it. */
	private WriteScriptRotationInternal( out: Float64Array, offset: number ): void {
		if ( this._state.Slot < 0
			|| this._store!.ScriptRotation[this._state.Slot] !== 1 ) {
			return;
		}
		out[offset + 3] = this.Rotation.X;
		out[offset + 4] = this.Rotation.Y;
		out[offset + 5] = this.Rotation.Z;
		out[offset + 6] = this.Rotation.W;
	}

	/** The step of the newest pose kept (-1: none). */
	private LastStepInternal(): number {
		return this._state.History?.LastStep( this._state.HistorySlot ) ?? -1;
	}

	/**
	 * Keeps a step's pose: the same step again replaces it, a full history
	 * drops its oldest.
	 */
	private RememberInternal( step: number, position: FVec3, rotation: FQuat ): void {
		if ( !this._state.History ) {
			this._state.History = this._state.Slot >= 0
				? this._store!.History : new CSPoseHistoryStore();
			this._state.HistorySlot = this._state.History.Take();
			if ( this._state.Slot >= 0 ) {
				this._store!.HistorySlots[this._state.Slot] =
					this._state.HistorySlot;
			}
		}

		if ( this.Basis === "legacy" ) {
			this._state.History.Remember(
				this._state.HistorySlot, step,
				position.X, position.Z === 0 ? 0 : -position.Z, position.Y,
				rotation.X, rotation.Z === 0 ? 0 : -rotation.Z, rotation.Y,
				rotation.W,
			);
		} else {
			this._state.History.Remember(
				this._state.HistorySlot, step,
				position.X, position.Y, position.Z,
				rotation.X, rotation.Y, rotation.Z, rotation.W,
			);
		}
	}

	public ToFlat(): [number, number, number, number, number, number, number] {
		return [
			this.Position.X, this.Position.Y, this.Position.Z,
			this.Rotation.X, this.Rotation.Y, this.Rotation.Z, this.Rotation.W,
		];
	}
}

/** Legacy constructor name. Same function as {@link CSTransform}. */
export { CSTransform as Transform };
