// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Task, TaskCompletionSource } from "@cse/task";
import type { SdfAppliedState } from "@cse/sdf";

import {
	PhysBodyType,
	PhysObjectKind,
	PhysOpType,
	PhysQueryType,
	PhysState,
} from "../../Workers/Common/CommonEnums";
import type {
	CharacterMoveOptionsDescriptor,
	CharacterMoverDescriptor,
	GameLogicToPhysicsMessage,
	PhysicsCommand,
	PhysicsQueryResult,
	PhysicsShapeDescriptor,
	PhysicsToGameLogicMessage,
	PhysicsWorldSettingsDescriptor,
	ProjectileSweepResult,
	ShapeCastResult,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
	type FlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import {
	PhysicsCommandWriter,
	QUERY_RESULT_STRIDE,
} from "../../Workers/Protocol/PhysicsCommandBuffer";
import { SyncTracker } from "../Core/SyncTracker";
import { Quat } from "../Math/Quat";
import { Vec3, type Vec3Tuple } from "../Math/Vec3";
import { StoredQuat, StoredVec3 } from "../Core/TransformStore";
import {
	BlenderToLegacyVector,
	WriteBlenderPose,
	WriteLegacyPose,
} from "../Math/WorldBasis";
import { LegacyPhysicsShape } from "./PhysicsShapeBasis";
import { DefaultGravity } from "../../Workers/Common/EngineConstants";

/**
 * Latest simulation state of a dynamic/kinematic body, refreshed every physics
 * step, in Blender world axes (+X right, +Y forward, +Z up).
 * Objects are reused - copy what you keep. GetLegacyBodyState provides the
 * explicitly named version-1 view for code still awaiting migration.
 */
export interface BodyState {
	readonly Position: Vec3;
	readonly Rotation: Quat;
	readonly LinearVelocity: Vec3;
	readonly AngularVelocity: Vec3;
}

/** Latest character result in Blender world coordinates. */
export interface CharacterState {
	IsOnFloor: boolean;
	readonly FloorNormal: Vec3;
	/** Entity id of whatever the character stood on (0 = nothing). */
	GroundEntityId: number;
	/** Plane-clipped velocity after sliding. */
	readonly Velocity: Vec3;
}

interface TrackedCharacterState extends CharacterState {
	readonly Legacy: CharacterState;
}

/** Native Blender pose and shape; capsule/cylinder axis is local Z. */
export interface SpawnBodyArgs {
	entityId: number;
	bodyType: PhysBodyType;
	shape: PhysicsShapeDescriptor;
	transform: FlatTransform;
	layer: number;
	mask: number;
	objectKind?: PhysObjectKind;
	mass?: number;
	continuousDetection?: boolean;
	renderSlot?: number;
}

/** Changes on spawn and teleport, even when an entity or slot is reused. */
export interface PhysicsRenderBinding {
	readonly Slot: number;
	Version: number;
	/** Zero until a matching pose is consumed by an accepted logic step. */
	Epoch: number;
	/** -1 until confirmed; loading steps do not establish this boundary. */
	FirstRawStep: number;
	FirstLogicalStep: number;
}

interface RenderBindingState extends PhysicsRenderBinding {
	EntityId: number;
	PoseEpoch: number;
	PoseVersion: number;
}

interface TrackedBodyState extends BodyState {
	readonly Legacy: BodyState;
	readonly Binding: RenderBindingState | undefined;
}

/**
 * A sphere sweep's answer (SweepSphereInto), written into the same object every
 * time: nothing is made per ask. `Pending` until the answer is in.
 * Basis selects both input and output coordinates; new code uses Blender.
 */
export class SweepHit {
	public constructor(
		public readonly Basis: "blender" | "legacy" = "blender",
	) {
		this.Normal = Basis === "blender" ? Vec3.Up() : Vec3.LegacyUp();
	}

	public Pending = false;

	public Hit = false;

	/** Where the sphere's centre stops (the end of the sweep without a hit). */
	public readonly Position = new Vec3();

	public readonly Point = new Vec3();

	public readonly Normal: Vec3;

	public Distance = 0;

	/** Entity id of what was hit (0 = nothing, or the SDF world's surface). */
	public HitEntityId = 0;
}

/** A query asked through a task: its type says how to read the answer. */
interface PendingQuery {
	type: PhysQueryType;
	legacy: boolean;
	source: TaskCompletionSource<PhysicsQueryResult>;
}

export interface OverlapEventData {
	entityA: number;
	entityB: number;
	entered: boolean;
}

/**
 * GameLogic's side of physics: method calls become one batched command message
 * per tick, and the latest snapshot is kept for synchronous reads. Everything
 * is addressed by entity id; queries return promises.
 */
export class PhysicsService {
	private readonly _port: MessagePort;

	/** The commands of the frame (one message at Flush). */
	private readonly _writer = new PhysicsCommandWriter();

	private readonly _kinds = new Map<number, PhysObjectKind>();

	private readonly _bodies = new Map<number, TrackedBodyState>();

	private readonly _renderBindings = new Map<number, RenderBindingState>();

	private readonly _renderBySlot: ( RenderBindingState | undefined )[] = [];

	/**
	 * Body lifecycle and confirmation, consumed by the runtime's render link.
	 */
	public OnRenderBinding: ( (
		entityId: number, binding: Readonly<PhysicsRenderBinding>,
		active: boolean,
	) => void ) | null = null;

	private readonly _pendingRenderBindings = new Set<RenderBindingState>();

	private _nextRenderVersion = 1;

	private _snapshotEpoch = 0;

	private _snapshotStep = -1;

	private _snapshotRenderVersion = 0;

	private readonly _characters = new Map<number, TrackedCharacterState>();

	private readonly _queries = new Map<number, PendingQuery>();

	/**
	 * The sweeps awaiting their answers (SweepSphereInto): ids and objects in
	 * kept slots, `_sweepCount` of them - a Map's delete re-made its table
	 * every answer (a few are ever in flight: found by a scan).
	 */
	private readonly _sweepIds: number[] = [];

	private readonly _sweepHits: ( SweepHit | null )[] = [];

	private _sweepCount = 0;

	/** The sweep awaiting this answer, taken out of the slots (or null). */
	private TakeSweep( queryId: number ): SweepHit | null {
		const ids = this._sweepIds;
		const hits = this._sweepHits;

		for ( let i = 0; i < this._sweepCount; i++ ) {
			if ( ids[i] === queryId ) {
				const hit = hits[i]!;
				const last = --this._sweepCount;

				ids[i] = ids[last]!;
				hits[i] = hits[last]!;
				hits[last] = null;
				return hit;
			}
		}
		return null;
	}

	private readonly _sync = new SyncTracker();

	private _nextQueryId = 1;

	private _awaitingReset = false;

	private readonly _gravity = { Poses: new Float64Array( 3 ) };

	/** Gravity of the loaded world in Blender coordinates (m/s²). */
	public readonly Gravity: Vec3 = new StoredVec3( this._gravity, 0 );

	/** Version-1 view retained for character motors awaiting migration. */
	public readonly LegacyGravity: Vec3 = new StoredVec3(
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
		step: number, overlaps: OverlapEventData[], epoch: number,
	) => void )
		| null = null;

	public OnReady: ( () => void ) | null = null;

	/** The physics stop reached the game-logic message queue. */
	public OnPaused: ( ( token: number ) => void ) | null = null;

	/** Installed SDF state, reported at its first completed physics step. */
	public OnSdfState: ( (
		step: number, epoch: number, state: SdfAppliedState | null,
	) => void ) | null = null;

	/**
	 * remote: the physics is in another process (the desktop's native one):
	 * nothing is transferred to it, and snapshot buffers don't go back (they
	 * would only be copied).
	 */
	public constructor( port: MessagePort, private readonly _remote = false ) {
		this.LegacyGravity.Set( ...DefaultGravity );
		this._port = port;
	}

	//#region Commands

	private Enqueue( command: PhysicsCommand ): void {
		this._writer.Object( command );
	}

	/**
	 * Sends everything queued since the last flush as one message, with the
	 * buffers read since (back to the physics for its next steps). The runtime
	 * calls this at the end of each tick/frame.
	 */
	public Flush(): void {
		const writer = this._writer;

		if ( this.Failed ) {
			writer.Clear();
			this._returning.length = 0;
			this._returningAnswers.length = 0;
			return;
		}
		if ( writer.Empty && this._returning.length === 0
			&& this._returningAnswers.length === 0 ) {
			return;
		}
		const transfer: Transferable[] = [];
		const message: GameLogicToPhysicsMessage = {
			commands: writer.Data,
			length: writer.Length,
			objects: writer.Objects,
			recycle: !this._remote,
		};

		if ( this._returning.length > 0 ) {
			message.buffers = this._returning.splice( 0 );
			transfer.push( ...message.buffers );
		}
		if ( this._returningAnswers.length > 0 ) {
			message.answers = this._returningAnswers.splice( 0 );
			transfer.push( ...message.answers );
		}
		if ( this._remote ) {
			// another process: a copy of what was written, the buffer stays
			message.commands = writer.Data.slice( 0, writer.Length );
			this._port.postMessage( message, transfer );
			writer.Clear();
		} else {
			transfer.push( writer.Data.buffer );
			this._port.postMessage( message, transfer );
			writer.Detach();
		}
	}

	/** Snapshot buffers read, going back with the next flush. */
	private readonly _returning: ArrayBuffer[] = [];

	/** Query answer buffers read, going back with the next flush. */
	private readonly _returningAnswers: ArrayBuffer[] = [];

	public SpawnBody( args: SpawnBodyArgs ): void {
		const transform: FlatTransform = [...args.transform];
		WriteLegacyPose( args.transform, 0, transform, 0 );
		this.SpawnLegacyBody( { ...args, transform,
			shape: LegacyPhysicsShape( args.shape ) } );
	}

	/** Explicit version-1 pose and shape adapter for old scene components. */
	public SpawnLegacyBody( args: SpawnBodyArgs ): void {
		const kind = args.objectKind ?? PhysObjectKind.Solid;
		this._kinds.set( args.entityId, kind );
		this.RemoveRenderBinding( args.entityId );
		const binding: RenderBindingState | undefined
			= args.bodyType === PhysBodyType.Dynamic
			&& args.renderSlot !== undefined && args.renderSlot >= 0
				? {
					EntityId: args.entityId,
					Slot: args.renderSlot, Version: this._nextRenderVersion++,
					Epoch: 0, FirstRawStep: -1, FirstLogicalStep: -1,
					PoseEpoch: 0, PoseVersion: 0,
				}
				: undefined;

		if ( binding ) {
			this._renderBindings.set( args.entityId, binding );
			this._pendingRenderBindings.add( binding );
			this._renderBySlot[binding.Slot] = binding;
			this.OnRenderBinding?.( args.entityId, binding, true );
		}

		if ( args.bodyType !== PhysBodyType.Static ) {
			const arrays = { Poses: new Float64Array( 13 ) };

			WriteBlenderPose( args.transform, 0, arrays.Poses, 0 );
			const view = ( legacy: boolean ): BodyState => ( {
				Position: new StoredVec3( arrays, 0, legacy ),
				Rotation: new StoredQuat( arrays, 3, legacy ),
				LinearVelocity: new StoredVec3( arrays, 7, legacy ),
				AngularVelocity: new StoredVec3( arrays, 10, legacy ),
			} );

			this._bodies.set( args.entityId, {
				...view( false ), Binding: binding, Legacy: view( true ),
			} );
		}

		const command: PhysicsCommand = {
			operation: PhysOpType.SpawnBody,
			entityId: args.entityId,
			bodyType: args.bodyType,
			shape: args.shape,
			transform: args.transform,
			layer: args.layer,
			mask: args.mask,
			objectKind: kind,
			...( binding ? {
				renderSlot: binding.Slot, renderVersion: binding.Version,
			} : {} ),
			...( args.mass !== undefined ? { mass: args.mass } : {} ),
			...( args.continuousDetection !== undefined
				? { continuousDetection: args.continuousDetection }
				: {} ),
		};
		this.Enqueue( command );
	}

	public RemoveBody( entityId: number ): void {
		this.RemoveRenderBinding( entityId );
		this._kinds.delete( entityId );
		this._bodies.delete( entityId );
		this._characters.delete( entityId );
		this._writer.RemoveBody( entityId );
	}

	private readonly _poseScratch: FlatTransform = [0, 0, 0, 0, 0, 0, 1];

	/** Teleport a body using a Blender world pose. */
	public SetPose( entityId: number, transform: FlatTransform ): void {
		WriteLegacyPose( transform, 0, this._poseScratch, 0 );
		this.SetLegacyPose( entityId, this._poseScratch );
	}

	/** A kinematic target in Blender world coordinates. */
	public SetKinematicTarget(
		entityId: number,
		transform: FlatTransform,
	): void {
		WriteLegacyPose( transform, 0, this._poseScratch, 0 );
		this.SetLegacyKinematicTarget( entityId, this._poseScratch );
	}

	/** Teleport (dynamic/kinematic). */
	public SetLegacyPose( entityId: number, transform: FlatTransform ): void {
		this._writer.Pose( PhysOpType.SetPose, entityId, transform );
		const binding = this._renderBindings.get( entityId );

		if ( binding ) {
			binding.Version = this._nextRenderVersion++;
			binding.Epoch = 0;
			binding.FirstRawStep = -1;
			binding.FirstLogicalStep = -1;
			binding.PoseEpoch = 0;
			binding.PoseVersion = 0;
			this._pendingRenderBindings.add( binding );
			this.Enqueue( {
				operation: PhysOpType.BindRenderPose, entityId,
				renderSlot: binding.Slot, renderVersion: binding.Version,
			} );
			this.OnRenderBinding?.( entityId, binding, true );
		}
	}

	public GetRenderBinding(
		entityId: number,
	): Readonly<PhysicsRenderBinding> | undefined {
		return this._renderBindings.get( entityId );
	}

	private RemoveRenderBinding( entityId: number ): void {
		const binding = this._renderBindings.get( entityId );

		if ( binding ) {
			this.OnRenderBinding?.( entityId, binding, false );
			if ( this._renderBySlot[binding.Slot] === binding ) {
				this._renderBySlot[binding.Slot] = undefined;
			}
			this._pendingRenderBindings.delete( binding );
			this._renderBindings.delete( entityId );
		}
	}

	/** A Transform switched between physics interpolation and script poses. */
	public NotifyRenderInterpolation( slot: number ): void {
		const binding = this._renderBySlot[slot];

		if ( binding ) {
			this.OnRenderBinding?.( binding.EntityId, binding, true );
		}
	}

	/**
	 * Called after RunPhysicsSync, only for a step accepted outside loading.
	 * Old Steps already in flight cannot confirm a newer spawn/teleport.
	 * A processed command alone is insufficient: the cached body state must
	 * contain a pose received at or after that version, in the same world.
	 * This boundary does not yet authorize a mesh or a direct pose interval.
	 */
	public ConfirmRenderStep( logicalStep: number ): void {
		if ( this._pendingRenderBindings.size === 0 || this.Failed
			|| this._snapshotEpoch <= 0 ) {
			return;
		}
		for ( const binding of this._pendingRenderBindings ) {
			if ( binding.PoseEpoch === this._snapshotEpoch
				&& binding.PoseVersion >= binding.Version
				&& this._snapshotRenderVersion >= binding.Version ) {
				binding.Epoch = this._snapshotEpoch;
				binding.FirstRawStep = this._snapshotStep;
				binding.FirstLogicalStep = logicalStep;
				this._pendingRenderBindings.delete( binding );
				this.OnRenderBinding?.( binding.EntityId, binding, true );
			}
		}
	}

	/**
	 * For script-driven kinematic bodies: derives velocity from the movement
	 * since last tick so riders get carried.
	 */
	public SetLegacyKinematicTarget(
		entityId: number,
		transform: FlatTransform,
	): void {
		this._writer.Pose( PhysOpType.SetKinematicTarget, entityId, transform );
	}

	/** Blender world-space velocity (+X right, +Y forward, +Z up). */
	public SetLinearVelocity( entityId: number, velocity: Vec3 ): void {
		this._writer.Velocity(
			PhysOpType.SetLinearVelocity, entityId,
			velocity.X, velocity.Z, velocity.Y === 0 ? 0 : -velocity.Y,
		);
	}

	/** Angular velocity about the Blender world axes, in radians per second. */
	public SetAngularVelocity( entityId: number, velocity: Vec3 ): void {
		this._writer.Velocity(
			PhysOpType.SetAngularVelocity, entityId,
			velocity.X, velocity.Z, velocity.Y === 0 ? 0 : -velocity.Y,
		);
	}

	/**
	 * Impulse and world-space offset from the body's centre, in Blender axes.
	 */
	public ApplyImpulse(
		entityId: number, impulse: Vec3, worldOffsetFromCenterOfMass?: Vec3,
	): void {
		const offset = worldOffsetFromCenterOfMass;
		const y = offset?.Y ?? 0;

		this._writer.ApplyImpulse(
			entityId, impulse.X, impulse.Z, impulse.Y === 0 ? 0 : -impulse.Y,
			offset?.X ?? 0, offset?.Z ?? 0, y === 0 ? 0 : -y,
		);
	}

	/** Version-1 compatibility; new callers use SetLinearVelocity. */
	public SetLegacyLinearVelocity( entityId: number, velocity: Vec3 ): void {
		this._writer.Velocity(
			PhysOpType.SetLinearVelocity, entityId, velocity.X, velocity.Y,
			velocity.Z,
		);
	}

	/** Version-1 compatibility; new callers use SetAngularVelocity. */
	public SetLegacyAngularVelocity( entityId: number, velocity: Vec3 ): void {
		this._writer.Velocity(
			PhysOpType.SetAngularVelocity, entityId, velocity.X, velocity.Y,
			velocity.Z,
		);
	}

	/**
	 * Version-1 compatibility. `worldOffsetFromCenterOfMass` is where the
	 * impulse is applied, relative to the body's centre.
	 */
	public ApplyLegacyImpulse(
		entityId: number,
		impulse: Vec3,
		worldOffsetFromCenterOfMass?: Vec3,
	): void {
		const offset = worldOffsetFromCenterOfMass;

		this._writer.ApplyImpulse(
			entityId, impulse.X, impulse.Y, impulse.Z, offset?.X ?? 0,
			offset?.Y ?? 0, offset?.Z ?? 0,
		);
	}

	public SetAwake( entityId: number, awake: boolean ): void {
		this._writer.SetAwake( entityId, awake );
	}

	/**
	 * Queues one collide-and-slide move for the next physics step (the latest
	 * call per character wins).
	 */
	public MoveCharacter(
		entityId: number,
		velocity: Vec3,
		layer: number,
		mask: number,
		options?: CharacterMoveOptionsDescriptor,
	): void {
		this._writer.MoveCharacter(
			entityId, velocity.X, velocity.Z,
			velocity.Y === 0 ? 0 : -velocity.Y, layer, mask, options,
		);
	}

	/** Version-1 velocity for character motors awaiting migration. */
	public MoveLegacyCharacter(
		entityId: number,
		velocity: Vec3,
		layer: number,
		mask: number,
		options?: CharacterMoveOptionsDescriptor,
	): void {
		this._writer.MoveCharacter(
			entityId, velocity.X, velocity.Y, velocity.Z, layer, mask, options,
		);
	}

	/**
	 * Hands a character to the physics: its movement preset runs inside the
	 * physics step with the mover (the floor of that very step, no step of
	 * delay); null takes it back to MoveCharacter.
	 */
	public SetCharacterMover(
		entityId: number,
		mover: CharacterMoverDescriptor | null,
	): void {
		this.Enqueue(
			{ operation: PhysOpType.SetCharacterMover, entityId, mover },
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
		wish: Vec3,
		jump: boolean,
		noclip: boolean,
		noclipSpeed: number,
		velocity?: Vec3,
	): void {
		const v = this._intentVelocity;

		if ( velocity ) {
			v[0] = velocity.X;
			v[1] = velocity.Z;
			v[2] = velocity.Y === 0 ? 0 : -velocity.Y;
		}
		this._writer.CharacterIntent(
			entityId, wish.X, wish.Z, wish.Y === 0 ? 0 : -wish.Y,
			jump, noclip, noclipSpeed,
			velocity ? v : null,
		);
	}

	private readonly _intentVelocity = new Float64Array( 3 );

	//#endregion

	//#region Queries

	/** A query id, its answer awaited through a task. */
	private Ask<T extends PhysicsQueryResult>(
		type: PhysQueryType,
		legacy = false,
	): [number, Task<T>] {
		const queryId = this._nextQueryId++;
		const source = new TaskCompletionSource<PhysicsQueryResult>();

		this._queries.set( queryId, { type, source, legacy } );
		return [queryId, source.Task as unknown as Task<T>];
	}

	/**
	 * Sweeps a sphere from `origin` along `direction` (need not be normalised)
	 * in Blender world coordinates, returning Blender position/point/normal.
	 */
	public SweepSphere(
		origin: Vec3, direction: Vec3, maxDistance: number, radius: number,
		layer: number, mask: number, excludeEntityId?: number,
	): Task<ShapeCastResult> {
		const [queryId, task] = this.Ask<ShapeCastResult>(
			PhysQueryType.SweepSphere,
		);

		this._writer.SweepSphere(
			queryId, origin.X, origin.Z, origin.Y === 0 ? 0 : -origin.Y,
			direction.X, direction.Z, direction.Y === 0 ? 0 : -direction.Y,
			maxDistance, radius, layer, mask, excludeEntityId,
		);
		return task;
	}

	/**
	 * SweepSphere answered into `into` (no task, nothing made per ask): it is
	 * Pending until the answer is in, then holds it until the next ask.
	 * Inputs and results use into.Basis (Blender unless explicitly legacy).
	 */
	public SweepSphereInto(
		into: SweepHit,
		origin: Vec3, direction: Vec3, maxDistance: number, radius: number,
		layer: number, mask: number, excludeEntityId?: number,
	): void {
		if ( this.Failed ) {
			into.Pending = false;
			into.Hit = false;
			return;
		}
		const queryId = this._nextQueryId++;

		into.Pending = true;
		this._sweepIds[this._sweepCount] = queryId;
		this._sweepHits[this._sweepCount++] = into;
		const legacy = into.Basis === "legacy";

		this._writer.SweepSphere(
			queryId, origin.X, legacy ? origin.Y : origin.Z,
			legacy ? origin.Z : origin.Y === 0 ? 0 : -origin.Y,
			direction.X, legacy ? direction.Y : direction.Z,
			legacy ? direction.Z : direction.Y === 0 ? 0 : -direction.Y,
			maxDistance, radius, layer, mask, excludeEntityId,
		);
	}

	/**
	 * Moves a sphere by velocity * dt as a sweep: reports the first thing it
	 * touches, never tunnels. Moves nothing itself.
	 * Inputs and position/point/normal results use Blender world coordinates.
	 */
	public SweepProjectile(
		entityId: number, position: Vec3, velocity: Vec3, dt: number,
		radius: number, layer: number, mask: number,
	): Task<ProjectileSweepResult> {
		return this.ProjectileQuery(
			entityId, position, velocity, dt, radius, layer, mask, false,
		);
	}

	/** Version-1 projectile consumers awaiting their component migration. */
	public SweepLegacyProjectile(
		entityId: number, position: Vec3, velocity: Vec3, dt: number,
		radius: number, layer: number, mask: number,
	): Task<ProjectileSweepResult> {
		return this.ProjectileQuery(
			entityId, position, velocity, dt, radius, layer, mask, true,
		);
	}

	private ProjectileQuery(
		entityId: number, position: Vec3, velocity: Vec3, dt: number,
		radius: number, layer: number, mask: number, legacy: boolean,
	): Task<ProjectileSweepResult> {
		const [queryId, task] = this.Ask<ProjectileSweepResult>(
			PhysQueryType.SweepProjectile, legacy,
		);

		this._writer.SweepProjectile(
			queryId, entityId,
			legacy
				? position.ToTuple()
				: PhysicsService.LegacyVector( position ),
			legacy
				? velocity.ToTuple()
				: PhysicsService.LegacyVector( velocity ), dt,
			radius, layer, mask,
		);
		return task;
	}

	public IsAwake( entityId: number ): Task<boolean> {
		const [queryId, task] = this.Ask<{ awake: boolean; }>(
			PhysQueryType.AwakeState,
		);

		this._writer.AwakeState( queryId, entityId );
		return task.then( ( result ) => result.awake );
	}

	//#endregion

	//#region State

	/** Latest body pose and velocities in Blender world coordinates. */
	public GetBodyState( entityId: number ): BodyState | undefined {
		return this._bodies.get( entityId );
	}

	/** Version-1 coordinate view of the same cached body state. */
	public GetLegacyBodyState( entityId: number ): BodyState | undefined {
		return this._bodies.get( entityId )?.Legacy;
	}

	public GetCharacterState( entityId: number ): CharacterState | undefined {
		return this._characters.get( entityId );
	}

	/** Version-1 view of the same cached character result. */
	public GetLegacyCharacterState(
		entityId: number,
	): CharacterState | undefined {
		return this._characters.get( entityId )?.Legacy;
	}

	public GetKind( entityId: number ): PhysObjectKind | undefined {
		return this._kinds.get( entityId );
	}

	/**
	 * Registers a character so its per-step results get tracked. Called by
	 * CharacterBody.
	 */
	public RegisterCharacter( entityId: number ): CharacterState {
		const arrays = { Poses: new Float64Array( [0, 0, 1, 0, 0, 0] ) };
		const state: CharacterState = {
			IsOnFloor: false,
			FloorNormal: new StoredVec3( arrays, 0 ),
			GroundEntityId: 0,
			Velocity: new StoredVec3( arrays, 3 ),
		};
		const legacy: CharacterState = {
			get IsOnFloor() {
				return state.IsOnFloor;
			},
			set IsOnFloor( value ) {
				state.IsOnFloor = value;
			},
			get GroundEntityId() {
				return state.GroundEntityId;
			},
			set GroundEntityId( value ) {
				state.GroundEntityId = value;
			},
			FloorNormal: new StoredVec3( arrays, 0, true ),
			Velocity: new StoredVec3( arrays, 3, true ),
		};
		const tracked = Object.assign( state, { Legacy: legacy } );
		this._characters.set( entityId, tracked );
		return tracked;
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
			PhysicsWorldSettingsDescriptor,
			"zUp" | "legacyGameCoordinates"
		>,
	): Promise<void> {
		return this.ResetLegacyWorld( { ...settings,
			gravity: BlenderToLegacyVector( settings.gravity ),
			zUp: true, legacyGameCoordinates: true } );
	}

	/** Explicit version-1 settings boundary for existing scene manifests. */
	public async ResetLegacyWorld(
		settings: PhysicsWorldSettingsDescriptor,
	): Promise<void> {
		this._writer.Clear();
		this._kinds.clear();
		this._bodies.clear();
		for ( const binding of this._renderBindings.values() ) {
			this.OnRenderBinding?.( binding.EntityId, binding, false );
		}
		this._renderBindings.clear();
		this._renderBySlot.length = 0;
		this._pendingRenderBindings.clear();
		this._snapshotEpoch = 0;
		this._snapshotStep = -1;
		this._snapshotRenderVersion = 0;
		this._characters.clear();
		this._queries.clear();
		// the old world's sweeps get no answer: none hit
		for ( let i = 0; i < this._sweepCount; i++ ) {
			this._sweepHits[i]!.Pending = false;
			this._sweepHits[i]!.Hit = false;
			this._sweepHits[i] = null;
		}
		this._sweepCount = 0;
		this.LegacyGravity.Set( ...settings.gravity );
		if ( this.Failed ) {
			return;
		} // nobody to reset (and nobody to acknowledge)
		this._awaitingReset = true;

		this.Enqueue( { operation: PhysOpType.ResetWorld, settings } );
		const acknowledged = this._sync.Begin(
			( token ) => this._writer.Sync( token ),
		);
		this.Flush();
		await acknowledged;
		this._awaitingReset = false;
	}

	/**
	 * Resolves once every command queued so far has been applied by
	 * PhysicsWorker.
	 */
	public Sync(): Task {
		if ( this.Failed ) {
			return Task.CompletedTask;
		}
		const acknowledged = this._sync.Begin(
			( token ) => this._writer.Sync( token ),
		);
		this.Flush();
		return acknowledged;
	}

	//#endregion

	//#region Incoming

	public HandleMessage( message: PhysicsToGameLogicMessage ): void {
		switch ( message.state ) {
			case PhysState.Ready:
				this.Ready = true;
				this.OnReady?.();
				break;

			case PhysState.Failed:
				this.Failed = true;
				this.FailureMessage = message.message;
				for ( const binding of this._renderBindings.values() ) {
					this.OnRenderBinding?.( binding.EntityId, binding, false );
				}
				// boot must not wait for a "ready" that will never come
				this.OnReady?.();
				break;

			case PhysState.SyncAck:
				this._sync.Acknowledge( message.token );
				break;

			case PhysState.Paused:
				this.OnPaused?.( message.token );
				break;

			case PhysState.QueryResult:
				this.ReturnCommandBuffers( message.buffers );
				this.ApplyAnswers( message.results, message.count );
				if ( !this._remote ) {
					this._returningAnswers.push( message.results.buffer );
				}
				break;

			case PhysState.Step:
				this.ReturnCommandBuffers( message.buffers );
				// Snapshots racing past a world reset belong to the old world.
				if ( this._awaitingReset ) {
					break;
				}
				this.ApplySnapshot( message );
				break;
		}
	}

	/** Command buffers the physics has read: the writer's again. */
	private ReturnCommandBuffers( buffers?: ArrayBuffer[] | null ): void {
		if ( buffers ) {
			this._writer.Pool.ReturnAll( buffers );
		}
	}

	/** The answers to queries: QUERY_RESULT_STRIDE doubles each. */
	private ApplyAnswers( r: Float64Array, count: number ): void {
		for ( let i = 0; i < count; i++ ) {
			const a = i * QUERY_RESULT_STRIDE;
			const queryId = r[a]!;
			const into = this.TakeSweep( queryId );

			if ( into ) {
				into.Hit = r[a + 1] === 1;
				const legacy = into.Basis === "legacy";

				PhysicsService.ReadVectorInto(
					into.Position,
					r,
					a + 2,
					legacy,
				);
				PhysicsService.ReadVectorInto( into.Point, r, a + 5, legacy );
				PhysicsService.ReadVectorInto( into.Normal, r, a + 8, legacy );
				into.Distance = r[a + 11]!;
				into.HitEntityId = r[a + 12]!;
				into.Pending = false;
				continue;
			}
			const query = this._queries.get( queryId );

			if ( !query ) {
				continue;
			}
			this._queries.delete( queryId );
			query.source.TrySetResult(
				PhysicsService.ReadAnswer( query.type, r, a, query.legacy ),
			);
		}
	}

	private static ReadVectorInto(
		into: Vec3, r: Float64Array, at: number, legacy: boolean,
	): void {
		into.Set(
			r[at]!, legacy ? r[at + 1]! : r[at + 2] === 0 ? 0 : -r[at + 2]!,
			legacy ? r[at + 2]! : r[at + 1]!,
		);
	}

	private static ReadAnswer(
		type: PhysQueryType,
		r: Float64Array,
		a: number,
		legacy: boolean,
	): PhysicsQueryResult {
		if ( type === PhysQueryType.AwakeState ) {
			return { awake: r[a + 1] === 1 };
		}
		const hit = {
			hit: r[a + 1] === 1,
			position: PhysicsService.ReadVector( r, a + 2, legacy ),
			point: PhysicsService.ReadVector( r, a + 5, legacy ),
			normal: PhysicsService.ReadVector( r, a + 8, legacy ),
			hitEntityId: r[a + 12]!,
		};

		return type === PhysQueryType.SweepSphere
			? { ...hit, distance: r[a + 11]! }
			: hit;
	}

	private static ReadVector(
		r: Float64Array, at: number, legacy: boolean,
	): Vec3Tuple {
		return legacy ? [r[at]!, r[at + 1]!, r[at + 2]!]
			: [r[at]!, r[at + 2] === 0 ? 0 : -r[at + 2]!, r[at + 1]!];
	}

	private static LegacyVector( v: Vec3 ): Vec3Tuple {
		return [v.X, v.Z, v.Y === 0 ? 0 : -v.Y];
	}

	private ApplySnapshot(
		message: Extract<PhysicsToGameLogicMessage, { state: PhysState.Step; }>,
	): void {
		this._snapshotEpoch = message.epoch ?? 0;
		this._snapshotStep = message.step;
		this._snapshotRenderVersion = message.renderVersion ?? 0;
		const bodies = new Float64Array( message.bodies );

		for ( let i = 0; i < message.bodyCount; i++ ) {
			const b = i * BODY_STRIDE;
			const state = this._bodies.get( bodies[b]! );

			if ( !state ) {
				continue;
			} // removed on our side while this snapshot was in flight

			const binding = state.Binding;

			if ( binding && binding.FirstRawStep < 0 ) {
				binding.PoseEpoch = this._snapshotEpoch;
				binding.PoseVersion = this._snapshotRenderVersion;
			}

			state.Legacy.Position.Set(
				bodies[b + 1]!,
				bodies[b + 2]!,
				bodies[b + 3]!,
			);
			state.Legacy.Rotation.Set(
				bodies[b + 4]!,
				bodies[b + 5]!,
				bodies[b + 6]!,
				bodies[b + 7]!,
			);
			state.Legacy.LinearVelocity.Set(
				bodies[b + 8]!,
				bodies[b + 9]!,
				bodies[b + 10]!,
			);
			state.Legacy.AngularVelocity.Set(
				bodies[b + 11]!,
				bodies[b + 12]!,
				bodies[b + 13]!,
			);
		}

		const characters = new Float64Array( message.characters );

		for ( let i = 0; i < message.characterCount; i++ ) {
			const c = i * CHARACTER_STRIDE;
			const state = this._characters.get( characters[c]! )?.Legacy;

			if ( !state ) {
				continue;
			}

			state.IsOnFloor = characters[c + 1] === 1;
			state.FloorNormal.Set(
				characters[c + 2]!,
				characters[c + 3]!,
				characters[c + 4]!,
			);
			state.GroundEntityId = characters[c + 5]!;
			state.Velocity.Set(
				characters[c + 6]!,
				characters[c + 7]!,
				characters[c + 8]!,
			);
		}

		const events: OverlapEventData[] = [];
		const overlaps = message.overlaps;

		if ( overlaps ) {
			for ( let i = 0; i + 2 < overlaps.length; i += 3 ) {
				events.push(
					{
						entityA: overlaps[i]!,
						entityB: overlaps[i + 1]!,
						entered: overlaps[i + 2] === 1,
					},
				);
			}
		}

		if ( message.sdfState !== undefined ) {
			this.OnSdfState?.(
				message.step, message.epoch ?? 0, message.sdfState,
			);
		}
		this.OnStep?.( message.step, events, message.epoch ?? 0 );
		// read: back to the physics for its next steps
		if ( !this._remote ) {
			this._returning.push( message.bodies, message.characters );
		}
	}

	//#endregion
}

export type { Vec3Tuple };
