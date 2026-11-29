// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTask } from "@cse/task";
import type { FSdfAppliedState } from "@cse/sdf";

import {
	EPhysObjectKind,
	EPhysOpType,
	EPhysQueryType,
	EPhysState,
} from "../../Workers/Common/CommonEnums";
import type {
	FCharacterMoveOptionsDescriptor,
	FCharacterMoverDescriptor,
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
	FPhysicsWorldSettingsDescriptor,
	FProjectileSweepResult,
	FShapeCastResult,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import {
	type FFlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import { CSPhysicsWorldSync } from "./PhysicsWorldSync";
import type { FVec3, FVec3Tuple } from "../Math/Vec3";
import { CSTransformVectorProxy } from "../Core/TransformStore";
import {
	BlenderToLegacyVector,
} from "../Math/WorldBasis";
import {
	LegacyBodyArgs, CSPhysicsBodyPoseCommands, SpawnBodyCommand, WriteBodyImpulse, WriteBodyVelocity,
	type FSpawnBodyArgs,
} from "./PhysicsBodyCommands";
import {
	CSPhysicsRenderBindings,
	type FPhysicsRenderBinding,
} from "./PhysicsRenderBindings";
import { DefaultGravity } from "../../Workers/Common/EngineConstants";

import {
	CSPhysicsEntityStates, type FBodyState, type FCharacterState,
} from "./PhysicsEntityStates";

import type { FPhysicsSweepHit } from "./PhysicsQueryAnswers";
import { CSPhysicsCommandTransport } from "./PhysicsCommandTransport";
import { CSPhysicsCharacterCommands } from "./PhysicsCharacterCommands";
import { CSPhysicsPendingQueries } from "./PhysicsPendingQueries";
import { WriteProjectileSweep, WriteSphereSweep } from "./PhysicsSweepCommands";
import { ReadPhysicsOverlaps, type FOverlapEventData } from "./PhysicsOverlapEvents";
export type { FOverlapEventData } from "./PhysicsOverlapEvents";

export { FPhysicsSweepHit, SweepHit } from "./PhysicsQueryAnswers";
export type { FBodyState, FCharacterState } from "./PhysicsEntityStates";
export type { FSpawnBodyArgs } from "./PhysicsBodyCommands";


/**
 * GameLogic's side of physics: method calls become one batched command message
 * per tick, and the latest snapshot is kept for synchronous reads. Everything
 * is addressed by entity id; queries return promises.
 */
export class CSPhysicsService {
	private readonly _transport: CSPhysicsCommandTransport;

	private readonly _characterCommands: CSPhysicsCharacterCommands;

	private readonly _states = new CSPhysicsEntityStates();

	/**
	 * Body lifecycle and confirmation, consumed by the runtime's render link.
	 */
	public OnRenderBinding: ( (
		entityId: number, binding: Readonly<FPhysicsRenderBinding>,
		active: boolean,
	) => void ) | null = null;

	private readonly _bindings = new CSPhysicsRenderBindings(
		( entityId, binding, active ) => {
			this.OnRenderBinding?.( entityId, binding, active );
		},
	);

	private readonly _pendingQueries = new CSPhysicsPendingQueries();

	private readonly _sync: CSPhysicsWorldSync;

	private readonly _gravity = { Poses: new Float64Array( 3 ) };

	/** Gravity of the loaded world in Blender coordinates (m/s²). */
	public readonly Gravity: FVec3 = new CSTransformVectorProxy( this._gravity, 0 );

	/** Version-1 view retained for character motors awaiting migration. */
	public readonly LegacyGravity: FVec3 = new CSTransformVectorProxy(
		this._gravity, 0, true,
	);

	/** True once PhysicsWorker reported its wasm module is up. */
	public Ready = false;

	/**
	 * True if the wasm module failed to load: nothing will simulate, and
	 * queries/syncs resolve immediately.
	 */
	public Failed = false;

	public FailureMessage = "";

	/**
	 * Seconds between physics steps - also what OnPhysicsUpdate receives as dt.
	 */
	public FixedDelta = 1 / 60;

	/**
	 * Fired once per physics step, after the snapshot has been copied into this
	 * service, with that step's overlap transitions.
	 */
	public OnStep: ( (
		step: number, overlaps: FOverlapEventData[], epoch: number,
	) => void )
		| null = null;

	public OnReady: ( () => void ) | null = null;

	/** The physics stop reached the game-logic message queue. */
	public OnPaused: ( ( token: number ) => void ) | null = null;

	/** Installed SDF state, reported at its first completed physics step. */
	public OnSdfState: ( (
		step: number, epoch: number, state: FSdfAppliedState | null,
	) => void ) | null = null;

	/**
	 * remote: the physics is in another process (the desktop's native one):
	 * nothing is transferred to it, and snapshot buffers don't go back (they
	 * would only be copied).
	 */
	public constructor( port: MessagePort, remote = false ) {
		this.LegacyGravity.Set( ...DefaultGravity );
		this._transport = new CSPhysicsCommandTransport( port, remote );
		this._sync = new CSPhysicsWorldSync(
			( token ) => this._transport.Writer.Sync( token ),
		);
		this._bodyPoses = new CSPhysicsBodyPoseCommands( this._transport.Writer );
		this._characterCommands = new CSPhysicsCharacterCommands( this._transport.Writer );
	}

	//#region Commands

	private EnqueueInternal( command: FPhysicsCommand ): void {
		this._transport.Writer.Object( command );
	}

	public Flush(): void {
		this._transport.Flush( this.Failed );
	}

	public SpawnBody( args: FSpawnBodyArgs ): void {
		this.SpawnLegacyBody( LegacyBodyArgs( args ) );
	}

	/** Explicit version-1 pose and shape adapter for old scene components. */
	public SpawnLegacyBody( args: FSpawnBodyArgs ): void {
		const kind = args.objectKind ?? EPhysObjectKind.Solid;
		this._states.SetKind( args.entityId, kind );
		const binding = this._bindings.Assign(
			args.entityId, args.bodyType, args.renderSlot,
		);
		this._states.TrackBody( args, binding );
		this.EnqueueInternal( SpawnBodyCommand( args, kind, binding ) );
	}

	public RemoveBody( entityId: number ): void {
		this._bindings.Remove( entityId );
		this._states.Remove( entityId );
		this._transport.Writer.RemoveBody( entityId );
	}

	private readonly _bodyPoses: CSPhysicsBodyPoseCommands;

	/** Teleport a body using a Blender world pose. */
	public SetPose( entityId: number, transform: FFlatTransform ): void {
		this._bodyPoses.Write( EPhysOpType.SetPose, entityId, transform, false );
		this.RebindTeleportedBodyInternal( entityId );
	}

	/** A kinematic target in Blender world coordinates. */
	public SetKinematicTarget(
		entityId: number,
		transform: FFlatTransform,
	): void {
		this._bodyPoses.Write(
			EPhysOpType.SetKinematicTarget, entityId, transform, false,
		);
	}

	/** Teleport (dynamic/kinematic). */
	public SetLegacyPose( entityId: number, transform: FFlatTransform ): void {
		this._bodyPoses.Write( EPhysOpType.SetPose, entityId, transform, true );
		this.RebindTeleportedBodyInternal( entityId );
	}

	private RebindTeleportedBodyInternal( entityId: number ): void {
		const binding = this._bindings.Rebind( entityId );

		if ( binding ) {
			this.EnqueueInternal( {
				operation: EPhysOpType.BindRenderPose, entityId,
				renderSlot: binding.Slot, renderVersion: binding.Version,
			} );
			this.OnRenderBinding?.( entityId, binding, true );
		}
	}

	public GetRenderBinding(
		entityId: number,
	): Readonly<FPhysicsRenderBinding> | undefined {
		return this._bindings.Get( entityId );
	}

	/** A Transform switched between physics interpolation and script poses. */
	public NotifyRenderInterpolation( slot: number ): void {
		this._bindings.NotifySlot( slot );
	}

	/**
	 * Called after RunPhysicsSync, only for a step accepted outside loading.
	 * Old Steps already in flight cannot confirm a newer spawn/teleport.
	 * A processed command alone is insufficient: the cached body state must
	 * contain a pose received at or after that version, in the same world.
	 * This boundary does not yet authorize a mesh or a direct pose interval.
	 */
	public ConfirmRenderStep( logicalStep: number ): void {
		this._bindings.Confirm( logicalStep, this.Failed );
	}

	/**
	 * For script-driven kinematic bodies: derives velocity from the movement
	 * since last tick so riders get carried.
	 */
	public SetLegacyKinematicTarget(
		entityId: number,
		transform: FFlatTransform,
	): void {
		this._bodyPoses.Write(
			EPhysOpType.SetKinematicTarget, entityId, transform, true,
		);
	}

	/** Blender world-space velocity (+X right, +Y forward, +Z up). */
	public SetLinearVelocity( entityId: number, velocity: FVec3 ): void {
		WriteBodyVelocity(
			this._transport.Writer, EPhysOpType.SetLinearVelocity,
			entityId, velocity, false,
		);
	}

	/** Angular velocity about the Blender world axes, in radians per second. */
	public SetAngularVelocity( entityId: number, velocity: FVec3 ): void {
		WriteBodyVelocity(
			this._transport.Writer, EPhysOpType.SetAngularVelocity,
			entityId, velocity, false,
		);
	}

	/**
	 * Impulse and world-space offset from the body's centre, in Blender axes.
	 */
	public ApplyImpulse(
		entityId: number, impulse: FVec3, worldOffsetFromCenterOfMass?: FVec3,
	): void {
		WriteBodyImpulse(
			this._transport.Writer, entityId, impulse, false, worldOffsetFromCenterOfMass,
		);
	}

	/** Version-1 compatibility; new callers use SetLinearVelocity. */
	public SetLegacyLinearVelocity( entityId: number, velocity: FVec3 ): void {
		WriteBodyVelocity(
			this._transport.Writer, EPhysOpType.SetLinearVelocity,
			entityId, velocity, true,
		);
	}

	/** Version-1 compatibility; new callers use SetAngularVelocity. */
	public SetLegacyAngularVelocity( entityId: number, velocity: FVec3 ): void {
		WriteBodyVelocity(
			this._transport.Writer, EPhysOpType.SetAngularVelocity,
			entityId, velocity, true,
		);
	}

	/**
	 * Version-1 compatibility. `worldOffsetFromCenterOfMass` is where the
	 * impulse is applied, relative to the body's centre.
	 */
	public ApplyLegacyImpulse(
		entityId: number,
		impulse: FVec3,
		worldOffsetFromCenterOfMass?: FVec3,
	): void {
		WriteBodyImpulse(
			this._transport.Writer, entityId, impulse, true, worldOffsetFromCenterOfMass,
		);
	}

	public SetAwake( entityId: number, awake: boolean ): void {
		this._transport.Writer.SetAwake( entityId, awake );
	}

	/**
	 * Queues one collide-and-slide move for the next physics step (the latest
	 * call per character wins).
	 */
	public MoveCharacter(
		entityId: number,
		velocity: FVec3,
		layer: number,
		mask: number,
		options?: FCharacterMoveOptionsDescriptor,
	): void {
		this._characterCommands.Move( entityId, velocity, layer, mask, false, options );
	}

	/** Version-1 velocity for character motors awaiting migration. */
	public MoveLegacyCharacter(
		entityId: number,
		velocity: FVec3,
		layer: number,
		mask: number,
		options?: FCharacterMoveOptionsDescriptor,
	): void {
		this._characterCommands.Move( entityId, velocity, layer, mask, true, options );
	}

	/**
	 * Hands a character to the physics: its movement preset runs inside the
	 * physics step with the mover (the floor of that very step, no step of
	 * delay); null takes it back to MoveCharacter.
	 */
	public SetCharacterMover(
		entityId: number,
		mover: FCharacterMoverDescriptor | null,
	): void {
		this.EnqueueInternal(
			{ operation: EPhysOpType.SetCharacterMover, entityId, mover },
		);
	}

	/**
	 * What a character handed to the physics wants this frame; a jump is held
	 * until a step uses it. `velocity`: a script set the character's velocity
	 * (the physics carries on from it).
	 * Wish and optional velocity use Blender world coordinates.
	 */
	public SetCharacterIntent(
		entityId: number,
		wish: FVec3,
		jump: boolean,
		noclip: boolean,
		noclipSpeed: number,
		velocity?: FVec3,
	): void {
		this._characterCommands.Intent( entityId, wish, jump, noclip, noclipSpeed, velocity );
	}

	//#endregion

	//#region Queries

	/**
	 * Sweeps a sphere from `origin` along `direction` (need not be normalised)
	 * in Blender world coordinates, returning Blender position/point/normal.
	 */
	public SweepSphere(
		origin: FVec3, direction: FVec3, maxDistance: number, radius: number,
		layer: number, mask: number, excludeEntityId?: number,
	): CSTask<FShapeCastResult> {
		const [queryId, task] = this._pendingQueries.Ask<FShapeCastResult>(
			EPhysQueryType.SweepSphere,
		);

		WriteSphereSweep(
			this._transport.Writer, queryId, origin, direction, maxDistance, radius, layer, mask, false, excludeEntityId,
		);
		return task;
	}

	/**
	 * SweepSphere answered into `into` (no task, nothing made per ask): it is
	 * Pending until the answer is in, then holds it until the next ask.
	 * Inputs and results use into.Basis (Blender unless explicitly legacy).
	 */
	public SweepSphereInto(
		into: FPhysicsSweepHit,
		origin: FVec3, direction: FVec3, maxDistance: number, radius: number,
		layer: number, mask: number, excludeEntityId?: number,
	): void {
		if ( this.Failed ) {
			into.Pending = false;
			into.Hit = false;
			return;
		}
		const queryId = this._pendingQueries.BeginSweep( into );

		WriteSphereSweep(
			this._transport.Writer, queryId, origin, direction, maxDistance, radius, layer, mask, into.Basis === "legacy", excludeEntityId,
		);
	}

	/**
	 * Moves a sphere by velocity * dt as a sweep: reports the first thing it
	 * touches, never tunnels. Moves nothing itself.
	 * Inputs and position/point/normal results use Blender world coordinates.
	 */
	public SweepProjectile(
		entityId: number, position: FVec3, velocity: FVec3, dt: number,
		radius: number, layer: number, mask: number,
	): CSTask<FProjectileSweepResult> {
		return this.ProjectileQueryInternal(
			entityId, position, velocity, dt, radius, layer, mask, false,
		);
	}

	/** Version-1 projectile consumers awaiting their component migration. */
	public SweepLegacyProjectile(
		entityId: number, position: FVec3, velocity: FVec3, dt: number,
		radius: number, layer: number, mask: number,
	): CSTask<FProjectileSweepResult> {
		return this.ProjectileQueryInternal(
			entityId, position, velocity, dt, radius, layer, mask, true,
		);
	}

	private ProjectileQueryInternal(
		entityId: number, position: FVec3, velocity: FVec3, dt: number,
		radius: number, layer: number, mask: number, legacy: boolean,
	): CSTask<FProjectileSweepResult> {
		const [queryId, task] = this._pendingQueries.Ask<FProjectileSweepResult>(
			EPhysQueryType.SweepProjectile, legacy,
		);

		WriteProjectileSweep(
			this._transport.Writer, queryId, entityId, position, velocity, dt, radius, layer, mask, legacy,
		);
		return task;
	}

	public IsAwake( entityId: number ): CSTask<boolean> {
		const [queryId, task] = this._pendingQueries.Ask<{ awake: boolean; }>(
			EPhysQueryType.AwakeState,
		);

		this._transport.Writer.AwakeState( queryId, entityId );
		return task.then( ( result ) => result.awake );
	}

	//#endregion

	//#region State

	/** Latest body pose and velocities in Blender world coordinates. */
	public GetBodyState( entityId: number ): FBodyState | undefined {
		return this._states.GetBodyState( entityId );
	}

	/** Version-1 coordinate view of the same cached body state. */
	public GetLegacyBodyState( entityId: number ): FBodyState | undefined {
		return this._states.GetLegacyBodyState( entityId );
	}

	public GetCharacterState( entityId: number ): FCharacterState | undefined {
		return this._states.GetCharacterState( entityId );
	}

	/** Version-1 view of the same cached character result. */
	public GetLegacyCharacterState(
		entityId: number,
	): FCharacterState | undefined {
		return this._states.GetLegacyCharacterState( entityId );
	}

	public GetKind( entityId: number ): EPhysObjectKind | undefined {
		return this._states.GetKind( entityId );
	}

	/**
	 * Registers a character so its per-step results get tracked. Called by
	 * CharacterBody.
	 */
	public RegisterCharacter( entityId: number ): FCharacterState {
		return this._states.RegisterCharacter( entityId );
	}

	//#endregion

	//#region World lifecycle

	/**
	 * Throws away the simulation and builds a fresh one. Resolves once
	 * PhysicsWorker has done so; snapshots that were already in flight from the
	 * old world are ignored until then.
	 */
	public ResetWorld(
		settings: Omit<
			FPhysicsWorldSettingsDescriptor,
			"zUp" | "legacyGameCoordinates"
		>,
	): Promise<void> {
		return this.ResetLegacyWorld( { ...settings,
			gravity: BlenderToLegacyVector( settings.gravity ),
			zUp: true, legacyGameCoordinates: true } );
	}

	/** Explicit version-1 settings boundary for existing scene manifests. */
	public async ResetLegacyWorld(
		settings: FPhysicsWorldSettingsDescriptor,
	): Promise<void> {
		this._transport.Writer.Clear();
		this._states.Clear();
		this._bindings.Clear();
		this._pendingQueries.Reset();
		this.LegacyGravity.Set( ...settings.gravity );
		if ( this.Failed ) {
			return;
		} // nobody to reset (and nobody to acknowledge)
		this.EnqueueInternal( { operation: EPhysOpType.ResetWorld, settings } );
		const acknowledged = this._sync.BeginReset();
		this.Flush();
		await acknowledged;
	}

	/**
	 * Resolves once every command queued so far has been applied by
	 * PhysicsWorker.
	 */
	public Sync(): CSTask {
		if ( this.Failed ) {
			return CSTask.CompletedTask;
		}
		const acknowledged = this._sync.Begin();
		this.Flush();
		return acknowledged;
	}

	//#endregion

	//#region Incoming

	public HandleMessage( message: FPhysicsToGameLogicMessage ): void {
		switch ( message.state ) {
			case EPhysState.Ready:
				this.Ready = true;
				this.OnReady?.();
				break;

			case EPhysState.Failed:
				this.Failed = true;
				this.FailureMessage = message.message;
				this._bindings.Deactivate();
				// boot must not wait for a "ready" that will never come
				this.OnReady?.();
				break;

			case EPhysState.SyncAck:
				this._sync.Acknowledge( message.token );
				break;

			case EPhysState.Paused:
				this.OnPaused?.( message.token );
				break;

			case EPhysState.QueryResult:
				this._transport.ReturnCommands( message.buffers );
				this._pendingQueries.ApplyAnswers(
					message.results, message.count,
				);
				this._transport.ReturnAnswer( message.results.buffer );
				break;

			case EPhysState.Step:
				this._transport.ReturnCommands( message.buffers );
				// Snapshots racing past a world reset belong to the old world.
				if ( this._sync.AwaitingReset ) {
					break;
				}
				this.ApplySnapshotInternal( message );
				break;
		}
	}

	private ApplySnapshotInternal(
		message: Extract<FPhysicsToGameLogicMessage, { state: EPhysState.Step; }>,
	): void {
		this._bindings.ObserveSnapshot(
			message.epoch ?? 0, message.step, message.renderVersion ?? 0,
		);
		this._states.Apply(
			message.bodies, message.bodyCount,
			message.characters, message.characterCount,
			this._bindings,
		);

		const events = ReadPhysicsOverlaps( message.overlaps );

		if ( message.sdfState !== undefined ) {
			this.OnSdfState?.(
				message.step, message.epoch ?? 0, message.sdfState,
			);
		}
		this.OnStep?.( message.step, events, message.epoch ?? 0 );
		// read: back to the physics for its next steps
		this._transport.ReturnSnapshot( message.bodies, message.characters );
	}

	//#endregion
}

export type { FPhysicsRenderBinding, FVec3Tuple };

/** @deprecated Use FVec3Tuple. */
export type { FVec3Tuple as Vec3Tuple };

/** @deprecated Use FOverlapEventData. */
export type { FOverlapEventData as OverlapEventData } from "./PhysicsOverlapEvents";

/** @deprecated Use FBodyState. */
export type { FBodyState as BodyState } from "./PhysicsEntityStates";

/** @deprecated Use FCharacterState. */
export type { FCharacterState as CharacterState } from "./PhysicsEntityStates";

/** @deprecated Use FSpawnBodyArgs. */
export type { FSpawnBodyArgs as SpawnBodyArgs } from "./PhysicsBodyCommands";

/** @deprecated Use FPhysicsRenderBinding. */
export type { FPhysicsRenderBinding as PhysicsRenderBinding };

/** @deprecated Use CSPhysicsService. */
export { CSPhysicsService as PhysicsService };
