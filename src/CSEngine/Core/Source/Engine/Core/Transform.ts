// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Quat } from "../Math/Quat";
import { Vec3 } from "../Math/Vec3";
import { WriteLegacyPose } from "../Math/WorldBasis";
import { PoseHistoryStore } from "./PoseHistoryStore";
import {
	PoseStride,
	StoredQuat,
	StoredVec3,
	type TransformStore,
} from "./TransformStore";

/**
	 * World-space transform in Blender axes (+X right, +Y forward, +Z up).
	 * Physics-driven entities keep the
 * last few steps' poses, each with its step, and `WriteInterpolated` draws
 * the pose at a step time between them: steps that come late or several at
 * once (the physics worker catches up in bursts) don't show on screen.
 */
export class Transform {
	/** In the world's store (a view of its numbers), or a Vec3 of its own. */
	public readonly Position: Vec3;

	public readonly Rotation: Quat;

	/** Its numbers' place in the world's store (-1: none, its own numbers). */
	public get Slot(): number {
		return this._slot;
	}

	private _slot = -1;

	/**
	 * store: the world's - the pose lives in its dense arrays (a slot taken
	 * here, given back by Release); without, the pose is the transform's own.
	 */
	public constructor(
		private readonly _store: TransformStore | null = null,
		public readonly Basis: "blender" | "legacy" = "blender",
	) {
		if ( _store ) {
			this._slot = _store.Take();
			this.Position = new StoredVec3(
				_store, this._slot * PoseStride, Basis === "legacy",
			);
			this.Rotation = new StoredQuat(
				_store,
				this._slot * PoseStride + 3,
				Basis === "legacy",
			);
		} else {
			this.Position = new Vec3();
			this.Rotation = Quat.Identity();
		}
	}

	/**
	 * The entity is gone: its slot back to the store; the pose stays readable
	 * (and writable) as its own numbers.
	 */
	public Release(): void {
		if ( this._slot < 0 ) {
			return;
		}
		( this.Position as StoredVec3 ).Detach();
		( this.Rotation as StoredQuat ).Detach();
		if ( this._history ) {
			const shared = this._history;
			const slot = this._historySlot;

			this._history = shared.Clone( slot );
			this._historySlot = 0;
			shared.Release( slot );
		}
		this._store!.Release( this._slot );
		this._slot = -1;
	}

	public PreviousPosition = new Vec3();

	public PreviousRotation = Quat.Identity();

	/**
	 * True once something (a physics body component) feeds this transform with
	 * PushPhysicsPose.
	 */
	public get IsPhysicsDriven(): boolean {
		return this._isPhysicsDriven;
	}

	public set IsPhysicsDriven( driven: boolean ) {
		this._isPhysicsDriven = driven;
		if ( this._slot >= 0 ) {
			this._store!.SetInterpolated(
				this._slot, driven && this._history !== null ? 1 : 0,
			);
		}
	}

	/**
	 * Drawn rotation is the script's, not the physics timeline's. A
	 * kinematic spinner sets this: the body still carries the rotation,
	 * and the mesh must show the same turn.
	 */
	public set DrawScriptRotation( enabled: boolean ) {
		if ( this._slot >= 0 ) {
			this._store!.ScriptRotation[this._slot] = enabled ? 1 : 0;
		}
	}

	private _isPhysicsDriven = false;

	/** Shared dense histories, taken lazily on the first physics pose. */
	private _history: PoseHistoryStore | null = null;

	private _historySlot = -1;

	/**
	 * The pose of a physics step (TimeInfo.PhysicsStepCount; by default the
	 * one after the last).
	 */
	public PushPhysicsPose(
		position: Vec3,
		rotation: Quat,
		step = this.LastStep() + 1,
	): void {
		this.PreviousPosition.CopyFrom( this.Position );
		this.PreviousRotation.CopyFrom( this.Rotation );
		// steps without a pose (it slept): it stood where it was until now
		if ( this._history && step - this.LastStep() > 1 ) {
			this.Remember( step - 1, this.Position, this.Rotation );
		}
		this.Position.CopyFrom( position );
		this.Rotation.CopyFrom( rotation );
		this.Remember( step, position, rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * A kinematic body's target for a physics step (it is there at that step):
	 * kept like a physics pose, so it is drawn on the same timeline as the
	 * bodies the physics moves. The pose itself stays the scripts'.
	 */
	public PushTargetPose( step: number ): void {
		this.Remember( step, this.Position, this.Rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * A completed simulated pose for drawing a script-driven body. The live
	 * Position/Rotation remain the script's next target, not feedback from
	 * an older physics step.
	 */
	public PushSimulatedPose(
		position: Vec3, rotation: Quat, step: number,
	): void {
		this.Remember( step, position, rotation );
		this.IsPhysicsDriven = true;
	}

	/**
	 * Snap both poses to the same value (spawn / teleport) so no interpolation
	 * streak is drawn.
	 */
	public Teleport( position: Vec3, rotation?: Quat ): void {
		this.Position.CopyFrom( position );
		this.PreviousPosition.CopyFrom( position );
		if ( rotation ) {
			this.Rotation.CopyFrom( rotation );
			this.PreviousRotation.CopyFrom( rotation );
		}
		// drawn where it is now, whatever the step
		if ( this._history ) {
			const step = this.LastStep();

			this._history.Clear( this._historySlot );
			this.Remember( step, this.Position, this.Rotation );
		}
	}

	/** Drawn from the physics poses kept (else: as it is). */
	public get Interpolates(): boolean {
		return this.IsPhysicsDriven && this._history !== null;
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
		if ( this.IsPhysicsDriven && this._history ) {
			this._history.WriteInterpolated(
				this._historySlot, at, out, offset,
			);
			if ( this.Basis === "legacy" ) {
				WriteLegacyPose( out, offset, out, offset );
			}
			this.WriteScriptRotation( out, offset );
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
	private WriteScriptRotation( out: Float64Array, offset: number ): void {
		if ( this._slot < 0 || this._store!.ScriptRotation[this._slot] !== 1 ) {
			return;
		}
		out[offset + 3] = this.Rotation.X;
		out[offset + 4] = this.Rotation.Y;
		out[offset + 5] = this.Rotation.Z;
		out[offset + 6] = this.Rotation.W;
	}

	/** The step of the newest pose kept (-1: none). */
	private LastStep(): number {
		return this._history?.LastStep( this._historySlot ) ?? -1;
	}

	/**
	 * Keeps a step's pose: the same step again replaces it, a full history
	 * drops its oldest.
	 */
	private Remember( step: number, position: Vec3, rotation: Quat ): void {
		if ( !this._history ) {
			this._history = this._slot >= 0
				? this._store!.History : new PoseHistoryStore();
			this._historySlot = this._history.Take();
			if ( this._slot >= 0 ) {
				this._store!.HistorySlots[this._slot] = this._historySlot;
			}
		}

		if ( this.Basis === "legacy" ) {
			this._history.Remember(
				this._historySlot, step,
				position.X, position.Z === 0 ? 0 : -position.Z, position.Y,
				rotation.X, rotation.Z === 0 ? 0 : -rotation.Z, rotation.Y,
				rotation.W,
			);
		} else {
			this._history.Remember(
				this._historySlot, step,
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
