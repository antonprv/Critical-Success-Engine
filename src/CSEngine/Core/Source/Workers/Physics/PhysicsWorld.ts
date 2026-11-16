// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type {
	SdfAppliedState, SdfPhysicsChunk, SdfToPhysics,
} from "@cse/sdf";
import { Logger } from "../../Logging/Logger";
import { Quat } from "../../Engine/Math/Quat";
import { Vec3, type Vec3Tuple } from "../../Engine/Math/Vec3";
import { LegacyToBlenderVector } from "../../Engine/Math/WorldBasis";
import {
	PhysBodyType,
	PhysObjectKind,
	PhysOpType,
	PhysQueryType,
	PhysShape,
	PhysState,
} from "../Common/CommonEnums";
import type {
	CharacterMoveOptionsDescriptor,
	CharacterMoverDescriptor,
	PhysicsCommand,
	PhysicsShapeDescriptor,
	PhysicsToGameLogicMessage,
	PhysicsWorldSettingsDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
	type FlatTransform,
} from "../Protocol/TransformProtocol";
import {
	PhysicsCommandWriter,
	QUERY_RESULT_STRIDE,
} from "../Protocol/PhysicsCommandBuffer";
import { BufferPool } from "../Common/BufferPool";
import { ReadView, type PhysicsBridgeExports } from "./PhysicsBridgeContract";
import { PhysicsRenderPoseStore } from "./PhysicsRenderPoseStore";

type Tuple3 = [number, number, number];

/** Rotate one vector in place. A world-basis swap is a quarter turn about X. */
function RotateBasis( data: Float64Array | FlatTransform, at: number, toBlender: boolean ): void {
	const y = data[at + 1]!;
	const z = data[at + 2]!;
	data[at + 1] = toBlender && z !== 0 ? -z : z;
	data[at + 2] = !toBlender && y !== 0 ? -y : y;
}

/** Keep the collider's local frame and rotate its pose into the destination world. */
function RotateColliderPose( data: Float64Array | FlatTransform, at: number, toBlender: boolean ): void {
	RotateBasis( data, at, toBlender );
	const sin = toBlender ? Math.SQRT1_2 : -Math.SQRT1_2;
	const cos = Math.SQRT1_2;
	const x = data[at + 3]!, y = data[at + 4]!, z = data[at + 5]!, w = data[at + 6]!;
	data[at + 3] = cos * x + sin * w;
	data[at + 4] = cos * y - sin * z;
	data[at + 5] = cos * z + sin * y;
	data[at + 6] = cos * w - sin * x;
}

/** Snapshot buffers kept for reuse: a few steps can be in flight at once. */
const SnapshotPoolSize = 6;

/**
 * Defaults identical to Framework.Physics.CharacterMoveOptions /
 * PhysicsWorldSettings in C#.
 */
const DefaultCharacterOptions: Required<CharacterMoveOptionsDescriptor> = {
	maxSlideIterations: 4,
	skinWidth: 0.015,
	maxFloorAngleDegrees: 46,
	floorProbeDistance: 0.08,
};

interface ShapeEntry {
	id: number;
	/**
	 * Convex hulls only: CSPhysics re-centres the hull; this is that offset in
	 * the source points' local space.
	 */
	centroidOffset: Tuple3;
	capsule?: { radius: number; cylinderLength: number; };
	/** How far the shape reaches from its center (a sphere around it). */
	reach: number;
}

type SpawnCommand = Extract<
	PhysicsCommand,
	{ operation: PhysOpType.SpawnBody; }
>;

interface BodyEntry {
	renderIndex: number;
	entityId: number;
	/**
	 * Bridge body id (dynamic/kinematic) or static id (static) - see
	 * `bodyType`.
	 */
	handle: number;
	bodyType: PhysBodyType;
	centroidOffset: Tuple3;
	/** How far its shape reaches from its center. */
	reach: number;
}

interface CharacterEntry {
	entity: BodyEntry;
	/**
	 * The character's authoritative position. Deliberately NOT read back from
	 * the CSPhysics body: after Step() the kinematic body has been integrated
	 * by its own velocity (pose + v*dt), so reading it would move the character
	 * twice per tick. (The Godot original keeps the position on the node and
	 * only ever *writes* the body pose, for the same reason.)
	 */
	position: Tuple3;
	radius: number;
	cylinderLength: number;
	/**
	 * Moved by the physics itself inside its step (SetCharacterMover): no
	 * MoveCharacter here, its state is read back after each step.
	 */
	controlled: boolean;
	pending: {
		velocity: Tuple3;
		layer: number;
		mask: number;
		options: Required<CharacterMoveOptionsDescriptor>;
	} | null;

	// Results of the most recent MoveCharacter, reported every step until the
	// next one replaces them.
	isOnFloor: boolean;
	floorNormal: Tuple3;
	groundEntityId: number;
	velocity: Tuple3;
}

export interface PhysicsStepOutput {
	step: number;
	renderVersion: number;
	bodyCount: number;
	bodies: ArrayBuffer;
	characterCount: number;
	characters: ArrayBuffer;
	overlaps: Int32Array<ArrayBuffer> | null;
	/** Present only when the installed SDF sample changed; null invalidates. */
	sdfState?: SdfAppliedState | null;
}

/**
 * Everything that talks to a loaded PhysicsBridge: shapes, bodies, commands,
 * the engine side of the character controller (platform carry + MoveCharacter),
 * kinematic pose -> velocity, queries and stepping. No ports, no timing
 * (PhysicsWorker).
 */
export class PhysicsWorld {
	private readonly _bridge: PhysicsBridgeExports;

	private readonly _entities = new Map<number, BodyEntry>();

	private readonly _bodyIdToEntity = new Map<number, BodyEntry>();

	private readonly _characters = new Map<number, CharacterEntry>();

	/**
	 * The world was recreated (a scene load): called so the SDF worker sends
	 * its chunks again.
	 */
	public OnSdfReset: ( () => void ) | null = null;

	/** The SDF worker's scene, and its chunks' collision layer and mask. */
	private _sdfEpoch = 0;

	private _sdfState: SdfAppliedState | null = null;

	private _sdfStateChanged = false;

	private _sdfLayer = 1;

	private _sdfMask = -1;

	/**
	 * SDF chunks by key: their static and its current shape (the physics
	 * itself pushes bodies out of a chunk that closed over them).
	 */
	private readonly _sdfChunks = new Map<string, SdfChunkEntry>();

	/**
	 * Rebuilt SDF chunks waiting for the physics' spare time (ApplySdf), by
	 * key: a newer build replaces one still waiting. Their old meshes stay
	 * till then (a pit dug shows a step or two late; every rebuild at once
	 * left no time for the steps: the physics ran at a hundredth of real time
	 * in sdf-digging).
	 */
	private readonly _sdfQueued = new Map<
		string,
		{ chunk: SdfPhysicsChunk; message: SdfMessageEntry; }
	>();

	/** "chunks" messages in order: taken once none of their chunks waits. */
	private readonly _sdfMessages: SdfMessageEntry[] = [];

	private readonly _sdfTaken: number[] = [];

	private readonly _shapeCache = new Map<string, ShapeEntry>();

	private _stepIndex = 0;

	private _renderVersion = 0;

	public readonly RenderPoses: PhysicsRenderPoseStore | null;

	public constructor( bridge: PhysicsBridgeExports, renderPoses = false ) {
		this._bridge = bridge;
		this.RenderPoses = renderPoses ? new PhysicsRenderPoseStore() : null;
	}

	public get StepIndex(): number {
		return this._stepIndex;
	}

	//#region World lifecycle

	private _zUp = false;
	private _legacyGameCoordinates = false;

	/** The pose store follows the logical world, independently of the solver. */
	public get RenderPoseBasis(): "blender" | "legacy" {
		return this._zUp && !this._legacyGameCoordinates ? "blender" : "legacy";
	}

	public CreateWorld( settings: PhysicsWorldSettingsDescriptor ): void {
		let zUp = settings.zUp === true;
		if ( zUp && !this._bridge.CreateWorldZUp && settings.legacyGameCoordinates ) {
			Logger.LogWarning( "[PhysicsWorld] Bridge has no Z-up export. Using Y-up for this session." );
			zUp = false;
		}
		const legacyGameCoordinates = zUp && settings.legacyGameCoordinates === true;
		const [gx, gy, gz] = legacyGameCoordinates ? LegacyToBlenderVector( settings.gravity ) : settings.gravity;
		const create = zUp ? this._bridge.CreateWorldZUp : this._bridge.CreateWorld;
		if ( !create ) {
			throw new Error( "The physics WASM build does not support Z-up worlds." );
		}
		create.call(
			this._bridge,
			gx, gy, gz,
			settings.velocityIterations ?? 8,
			settings.substeps ?? 1,
			false, // single-threaded wasm build - see PhysicsBridge.CreateWorld
			settings.frictionCoefficient ?? 0.8,
			settings.maximumRecoveryVelocity ?? 2,
		);
		this._zUp = zUp;
		this._legacyGameCoordinates = legacyGameCoordinates;

		this._entities.clear();
		this._renderVersion = 0;
		this.RenderPoses?.Clear();
		this._bodyIdToEntity.clear();
		this._characters.clear();
		this._shapeCache.clear();
		this._sdfChunks.clear();
		this._sdfState = null;
		this._sdfStateChanged = true;
		this.DropSdfQueue();
		this.OnSdfReset?.();
	}

	/**
	 * A message from the SDF worker: a new scene drops the old one's chunks;
	 * chunks of an older scene still on their way are ignored. New chunks and
	 * removed ones go in at once (nothing falls where the ground is coming);
	 * rebuilt ones wait for ApplySdf. A complete moving batch is applied in
	 * this task instead: no simulation step can observe a partial surface.
	 */
	public HandleSdf( message: SdfToPhysics ): void {
		if ( message.Type === "begin" ) {
			this._sdfState = null;
			this._sdfStateChanged = true;
			this._sdfEpoch = message.Epoch;
			this._sdfLayer = message.Layer;
			this._sdfMask = message.Mask;
			this.DropSdfQueue();
			for ( const key of [ ...this._sdfChunks.keys() ] ) {
				this.RemoveSdfChunk( key );
			}
			return;
		}
		if ( message.Epoch !== this._sdfEpoch ) {
			this._sdfTaken.push( message.Epoch );
			return;
		}

		const entry: SdfMessageEntry = { epoch: message.Epoch, waiting: 0 };

		for ( const key of message.Removed ) {
			this.Unqueue( key );
			this.RemoveSdfChunk( key );
		}
		for ( const chunk of message.Built ) {
			this.Unqueue( chunk.Key );
			if ( !message.Atomic && this._sdfChunks.has( chunk.Key ) ) {
				this._sdfQueued.set( chunk.Key, { chunk, message: entry } );
				entry.waiting++;
			} else {
				this.SetSdfChunk( this.SdfCommand( chunk ), this._zUp );
			}
		}
		this._sdfMessages.push( entry );
		if ( message.Atomic ) {
			const state = message.DynamicState;

			this._sdfState = state ? {
				Epoch: message.Epoch, Version: state.Version,
				Ids: state.Ids.slice(), Data: state.Data.slice(),
			} : null;
			this._sdfStateChanged = true;
		}
		this.ReleaseSdfMessages();
	}

	/**
	 * Swaps waiting rebuilt chunks in, oldest first, until `deadline`
	 * (performance.now()) - at least one, so they never stall.
	 */
	public ApplySdf( deadline: number ): void {
		for ( const [key, queued] of this._sdfQueued ) {
			this._sdfQueued.delete( key );
			queued.message.waiting--;
			this.SetSdfChunk( this.SdfCommand( queued.chunk ), this._zUp );
			if ( performance.now() >= deadline ) {
				break;
			}
		}
		this.ReleaseSdfMessages();
	}

	/** Rebuilt chunks waiting for ApplySdf. */
	public get SdfQueued(): number {
		return this._sdfQueued.size;
	}

	/**
	 * The epochs of the "chunks" messages now all in, oldest first: the SDF
	 * worker is told each (it paces moving edits' chunks by them).
	 */
	public TakeSdfTaken(): number[] {
		return this._sdfTaken.splice( 0 );
	}

	private SdfCommand( chunk: SdfPhysicsChunk ): Extract<
		PhysicsCommand,
		{ operation: PhysOpType.SdfChunk; }
	> {
		return {
			operation: PhysOpType.SdfChunk,
			key: chunk.Key,
			positions: chunk.Positions,
			indices: chunk.Indices,
			layer: this._sdfLayer,
			mask: this._sdfMask,
			ownerId: 0,
		};
	}

	/** A newer build or a removal replaces a waiting one. */
	private Unqueue( key: string ): void {
		const queued = this._sdfQueued.get( key );

		if ( queued ) {
			queued.message.waiting--;
			this._sdfQueued.delete( key );
		}
	}

	private ReleaseSdfMessages(): void {
		while ( this._sdfMessages.length > 0
			&& this._sdfMessages[0]!.waiting === 0 ) {
			this._sdfTaken.push( this._sdfMessages.shift()!.epoch );
		}
	}

	/**
	 * A new scene or world: what waits is of the old one (taken all the same).
	 */
	private DropSdfQueue(): void {
		this._sdfQueued.clear();
		for ( const message of this._sdfMessages.splice( 0 ) ) {
			this._sdfTaken.push( message.epoch );
		}
	}

	//#endregion

	//#region Commands

	/**
	 * Commands as objects (tests, tools): written into a batch and applied as
	 * the game logic's are.
	 */
	public ApplyCommands(
		commands: PhysicsCommand[],
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		const writer = new PhysicsCommandWriter();

		for ( const command of commands ) {
			writer.Write( command );
		}
		this.ApplyBatch( writer.Data, writer.Length, writer.Objects, reply );
	}

	/**
	 * A frame's commands (`length` doubles of `data`, the PhysicsCommandBuffer
	 * layout; `objects` - the rare ones it names), read in place. `reply`
	 * receives what travels back at once: the sync acks, and the answers to
	 * the queries (one message for all of them, at the end).
	 */
	public ApplyBatch(
		data: Float64Array,
		length: number,
		objects: readonly PhysicsCommand[] | null,
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		let object = 0;
		let i = 0;

		this._answerCount = 0;
		while ( i < length ) {
			const operation = data[i] as PhysOpType;
			const size = PhysicsWorld.CommandSize( operation, data, i );

			try {
				if ( size === 1 ) {
					this.ApplyObject( objects![object++]! );
				} else {
					if ( this._legacyGameCoordinates ) this.RotateCommand( operation, data, i + 1 );
					this.ApplyCommand( operation, data, i + 1, reply );
				}
			} catch ( error ) {
				Logger.LogException(
					error,
					`[PhysicsWorld] command ${ String( operation ) } failed:`,
				);
			}
			i += size;
		}
		this.SendAnswers( reply );
	}

	/** Buffers belong to the worker until returned to the writer for reuse. */
	private RotateCommand( operation: PhysOpType, data: Float64Array, at: number ): void {
		switch ( operation ) {
			case PhysOpType.SetPose:
			case PhysOpType.SetKinematicTarget:
				RotateColliderPose( data, at + 1, true );
				break;
			case PhysOpType.ApplyImpulse:
				RotateBasis( data, at + 4, true );
				RotateBasis( data, at + 1, true );
				break;
			case PhysOpType.SetLinearVelocity:
			case PhysOpType.SetAngularVelocity:
			case PhysOpType.MoveCharacter:
				RotateBasis( data, at + 1, true );
				break;
			case PhysOpType.CharacterIntent:
				RotateBasis( data, at + 1, true );
				RotateBasis( data, at + 8, true );
				break;
			case PhysOpType.Query: {
				const type = data[at + 1];
				if ( type === PhysQueryType.AwakeState ) break;
				const origin = at + ( type === PhysQueryType.SweepProjectile ? 3 : 2 );
				RotateBasis( data, origin, true );
				RotateBasis( data, origin + 3, true );
				break;
			}
		}
	}

	/** The answers to the queries so far, in one message. */
	private SendAnswers(
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		const count = this._answerCount;

		if ( count === 0 ) {
			return;
		}
		const results = new Float64Array(
			this._answerPool.Take( count * QUERY_RESULT_STRIDE * 8 ),
		);

		for ( let k = 0; k < count * QUERY_RESULT_STRIDE; k++ ) {
			results[k] = this._answers[k]!;
		}
		this._answerCount = 0;
		reply(
			{ state: PhysState.QueryResult, count, results, buffers: null },
		);
	}

	/**
	 * Doubles a command takes (with its opcode); 1 - a rare one, the next of
	 * the batch's objects.
	 */
	private static CommandSize(
		operation: PhysOpType,
		data: Float64Array,
		at: number,
	): number {
		switch ( operation ) {
			case PhysOpType.RemoveBody:
			case PhysOpType.Sync:
				return 2;
			case PhysOpType.SetPose:
			case PhysOpType.SetKinematicTarget:
				return 9;
			case PhysOpType.SetLinearVelocity:
			case PhysOpType.SetAngularVelocity:
				return 5;
			case PhysOpType.ApplyImpulse:
				return 8;
			case PhysOpType.SetAwake:
				return 3;
			case PhysOpType.MoveCharacter:
				return 11;
			case PhysOpType.CharacterIntent:
				return 12;
			case PhysOpType.Query:
				return data[at + 2] === PhysQueryType.AwakeState ? 4 : 14;
			default:
				return 1;
		}
	}

	/** One command of a batch; its fields start at `at` (after the opcode). */
	private ApplyCommand(
		operation: PhysOpType,
		d: Float64Array,
		at: number,
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		switch ( operation ) {
			case PhysOpType.RemoveBody:
				this.RemoveBody( d[at]! );
				break;
			case PhysOpType.SetPose:
				this.Teleport( d[at]!, d, at + 1 );
				break;
			case PhysOpType.SetKinematicTarget: {
				const body = this.GetMovable( d[at]! );

				// the physics queues it and moves the body there, a step
				// each, with the velocity that takes it there
				if ( body ) {
					const p = this.CentroidPose( body, d, at + 1 );

					this._bridge.SetKinematicTarget(
						body.handle, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!, p[5]!,
						p[6]!,
					);
				}
				break;
			}
			case PhysOpType.SetLinearVelocity:
			case PhysOpType.SetAngularVelocity:
			case PhysOpType.ApplyImpulse: {
				const body = this.GetMovable( d[at]! );

				if ( !body ) {
					break;
				}
				// CSPhysics ignores velocity writes while a body sleeps
				this._bridge.SetAwakeState( body.handle, true );
				if ( operation === PhysOpType.SetLinearVelocity ) {
					this._bridge.SetLinearVelocity(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
					);
				} else if ( operation === PhysOpType.SetAngularVelocity ) {
					this._bridge.SetAngularVelocity(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
					);
				} else {
					this._bridge.ApplyImpulse(
						body.handle, d[at + 1]!, d[at + 2]!, d[at + 3]!,
						d[at + 4]!, d[at + 5]!, d[at + 6]!,
					);
				}
				break;
			}
			case PhysOpType.SetAwake: {
				const body = this.GetMovable( d[at]! );

				if ( body ) {
					this._bridge.SetAwakeState( body.handle, d[at + 1] === 1 );
				}
				break;
			}
			case PhysOpType.MoveCharacter:
				this.QueueCharacterMove( d, at );
				break;
			case PhysOpType.CharacterIntent: {
				const character = this._characters.get( d[at]! );

				if ( character?.controlled ) {
					this._bridge.SetCharacterIntent(
						character.entity.handle, d[at + 1]!, d[at + 2]!,
						d[at + 3]!,
						d[at + 4] === 1, d[at + 5] === 1, d[at + 6]!,
						d[at + 7] === 1, d[at + 8]!, d[at + 9]!, d[at + 10]!,
					);
				}
				break;
			}
			case PhysOpType.Query:
				this.RunQuery( d, at );
				break;
			case PhysOpType.Sync:
				// the queries before it are answered before it
				this.SendAnswers( reply );
				reply( { state: PhysState.SyncAck, token: d[at]! } );
				break;
		}
	}

	/** A rare command, as it came. */
	private ApplyObject( command: PhysicsCommand ): void {
		switch ( command.operation ) {
			case PhysOpType.SpawnBody:
				this.SpawnBody( command );
				this._renderVersion = Math.max(
					this._renderVersion, command.renderVersion ?? 0,
				);
				break;
			case PhysOpType.BindRenderPose: {
				const body = this._entities.get( command.entityId );

				if ( body && body.renderIndex >= 0 ) {
					this.RenderPoses!.Bind(
						body.renderIndex, command.renderSlot,
						command.renderVersion,
					);
				}
				this._renderVersion = Math.max(
					this._renderVersion, command.renderVersion,
				);
				break;
			}
			case PhysOpType.SetCharacterMover:
				this.SetCharacterMover( command.entityId, command.mover );
				break;
			case PhysOpType.ResetWorld:
				this.CreateWorld( command.settings );
				break;
			case PhysOpType.SdfChunk:
				this.SetSdfChunk( command, this._legacyGameCoordinates );
				break;
			case PhysOpType.RemoveSdfChunk:
				this.RemoveSdfChunk( command.key );
				break;
		}
	}

	/**
	 * Adds an SDF chunk, or swaps a rebuilt one in place (the static keeps
	 * its id, bodies resting on it wake up) and frees the old mesh.
	 */
	private SetSdfChunk(
		command: Extract<PhysicsCommand, { operation: PhysOpType.SdfChunk; }>,
		// The SDF worker streams legacy geometry. Direct commands use world axes.
		rotateFromLegacy = false,
	): void {
		const { positions, indices } = command;

		if ( positions.length === 0 || indices.length === 0 ) {
			this.RemoveSdfChunk( command.key );
			return;
		}
		const chunk = this._sdfChunks.get( command.key );
		const sameGeometry = chunk !== undefined
			&& this.SameSdfGeometry( chunk, positions, indices );
		const layer = command.layer | 0;
		const mask = command.mask | 0;
		const sameMetadata = chunk !== undefined && chunk.layer === layer
			&& chunk.mask === mask && chunk.ownerId === command.ownerId
			&& chunk.rotateFromLegacy === rotateFromLegacy;

		if ( sameGeometry && sameMetadata ) {
			return;
		}
		const shapeId = sameGeometry ? chunk.shapeId
			: this.BuildSdfShape( positions, indices );

		if ( shapeId === 0 ) {
			this.RemoveSdfChunk( command.key );
			return;
		}
		let staticId: number;

		if ( chunk && sameMetadata ) {
			staticId = chunk.staticId;
			this._bridge.SetStaticShape( staticId, shapeId );
		} else {
			if ( chunk ) {
				this._bridge.RemoveStatic( chunk.staticId );
			}
			staticId = this._bridge.AddStaticBody(
				shapeId, 0, 0, 0,
				rotateFromLegacy ? Math.SQRT1_2 : 0, 0, 0, rotateFromLegacy ? Math.SQRT1_2 : 1,
				layer, mask, command.ownerId, PhysObjectKind.Solid,
			);
		}
		if ( chunk && !sameGeometry ) {
			this._bridge.RemoveShape( chunk.shapeId );
		}
		this._sdfChunks.set( command.key, {
			staticId, shapeId, layer, mask, ownerId: command.ownerId, rotateFromLegacy,
			positionBits: sameGeometry ? chunk.positionBits : new Uint32Array(
				new Uint32Array( positions.buffer, positions.byteOffset,
					positions.length ),
			),
			indices: sameGeometry ? chunk.indices : indices.slice(),
		} );
		// Only an actual surface/filter change wakes bodies or pushes them out.
		this._bridge.SurfaceChanged( staticId );
	}

	/** Exact bits: copied snapshots cannot alias reused command buffers. */
	private SameSdfGeometry(
		chunk: SdfChunkEntry, positions: Float32Array, indices: Uint16Array,
	): boolean {
		if ( chunk.positionBits.length !== positions.length
			|| chunk.indices.length !== indices.length ) {
			return false;
		}
		const bits = new Uint32Array( positions.buffer, positions.byteOffset,
			positions.length );

		for ( let i = 0; i < bits.length; i++ ) {
			if ( bits[i] !== chunk.positionBits[i] ) {
				return false;
			}
		}
		for ( let i = 0; i < indices.length; i++ ) {
			if ( indices[i] !== chunk.indices[i] ) {
				return false;
			}
		}
		return true;
	}

	private BuildSdfShape(
		positions: Float32Array,
		indices: Uint16Array,
	): number {
		// the chunk's bytes into the bridge's own memory, then the mesh
		const view = this._bridge.ChunkBuffer(
			positions.byteLength + indices.byteLength,
		);

		try {
			view.set( new Uint8Array(
				positions.buffer,
				positions.byteOffset,
				positions.byteLength,
			) );
			view.set(
				new Uint8Array(
					indices.buffer,
					indices.byteOffset,
					indices.byteLength,
				),
				positions.byteLength,
			);
		} finally {
			view.dispose();
		}

		return this._bridge.AddIndexedMeshShape(
			positions.byteLength,
			indices.byteLength,
		);
	}

	private RemoveSdfChunk( key: string ): void {
		const chunk = this._sdfChunks.get( key );

		if ( chunk ) {
			this._bridge.RemoveStatic( chunk.staticId );
			this._bridge.RemoveShape( chunk.shapeId );
			this._sdfChunks.delete( key );
		}
	}

	/** The pose: [x, y, z, qx, qy, qz, qw] at `at` of `pose`. */
	private Teleport(
		entityId: number,
		pose: ArrayLike<number>,
		at: number,
	): void {
		const body = this.GetMovable( entityId );

		if ( !body ) {
			return;
		}
		const p = this.CentroidPose( body, pose, at );
		const character = this._characters.get( entityId );
		const upright = this._zUp && character !== undefined;

		this.SetPoseAwake(
			body,
			p[0]!,
			p[1]!,
			p[2]!,
			upright ? Math.SQRT1_2 : p[3]!,
			upright ? 0 : p[4]!,
			upright ? 0 : p[5]!,
			upright ? Math.SQRT1_2 : p[6]!,
		);
		if ( body.renderIndex >= 0 ) {
			if ( this._legacyGameCoordinates ) {
				const renderPose: FlatTransform = [
					pose[at]!, pose[at + 1]!, pose[at + 2]!, pose[at + 3]!,
					pose[at + 4]!, pose[at + 5]!, pose[at + 6]!,
				];
				RotateColliderPose( renderPose, 0, false );
				this.RenderPoses!.WritePose( body.renderIndex, renderPose, 0 );
			} else {
				this.RenderPoses!.WritePose( body.renderIndex, pose, at );
			}
		}

		if ( character ) {
			character.position[0] = pose[at]!;
			character.position[1] = pose[at + 1]!;
			character.position[2] = pose[at + 2]!;
		}
	}

	/**
	 * Hands a character to the physics (its traits and mover run inside the
	 * step) or takes it back (null).
	 */
	private SetCharacterMover(
		entityId: number,
		mover: CharacterMoverDescriptor | null,
	): void {
		const character = this._characters.get( entityId );

		if ( !character ) {
			return;
		}
		const handle = character.entity.handle;

		if ( !mover ) {
			this._bridge.RemoveCharacterController( handle );
			character.controlled = false;
			return;
		}
		const o = { ...DefaultCharacterOptions, ...mover.options };
		const p = mover.profile;
		this._bridge.SetCharacterController(
			handle, character.radius, character.cylinderLength,
			mover.layer | 0, mover.mask | 0,
			o.maxSlideIterations, o.skinWidth, o.maxFloorAngleDegrees,
			o.floorProbeDistance, mover.preset,
			p.GroundAcceleration, p.MaxSpeed, p.GroundFriction,
			p.AirAcceleration, p.AirMaxSpeed, p.AirControl,
			p.JumpHeight, p.JumpBufferTime, p.CoyoteTime,
			mover.doom3JumpHeightInches,
		);
		character.controlled = true;
		character.pending = null;
	}

	/** The state of the characters the physics moved this step. */
	private ReadControlledCharacters(): void {
		if ( !this.HasControlledCharacters() ) {
			return;
		}
		const states = ReadView( this._bridge.GetCharacterStates() );

		for ( let i = 0; i + 11 < states.length; i += 12 ) {
			const entry = this._bodyIdToEntity.get( states[i]! );
			const character = entry && this._characters.get( entry.entityId );

			if ( !character ) {
				continue;
			}
			character.position = [
				states[i + 1]!,
				states[i + 2]!,
				states[i + 3]!,
			];
			character.velocity = [
				states[i + 4]!,
				states[i + 5]!,
				states[i + 6]!,
			];
			character.isOnFloor = states[i + 7] === 1;
			character.floorNormal = [
				states[i + 8]!, states[i + 9]!, states[i + 10]!,
			];
			character.groundEntityId = states[i + 11]!;
		}
	}

	private HasControlledCharacters(): boolean {
		for ( const character of this._characters.values() ) {
			if ( character.controlled ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * A MoveCharacter of a batch (its fields at `at`: entity, velocity, layer,
	 * mask, the options - NaN: the default).
	 */
	private QueueCharacterMove( d: Float64Array, at: number ): void {
		const character = this._characters.get( d[at]! );

		if ( !character ) {
			return;
		}
		const option = ( k: number, fallback: number ): number => (
			Number.isNaN( d[at + 6 + k] ) ? fallback : d[at + 6 + k]!
		);

		character.pending = {
			velocity: [d[at + 1]!, d[at + 2]!, d[at + 3]!],
			layer: d[at + 4]!,
			mask: d[at + 5]!,
			options: {
				maxSlideIterations: option(
					0, DefaultCharacterOptions.maxSlideIterations,
				),
				skinWidth: option( 1, DefaultCharacterOptions.skinWidth ),
				maxFloorAngleDegrees: option(
					2, DefaultCharacterOptions.maxFloorAngleDegrees,
				),
				floorProbeDistance: option(
					3, DefaultCharacterOptions.floorProbeDistance,
				),
			},
		};
	}

	/**
	 * Dynamic or kinematic body for an entity, or undefined (statics have no
	 * body id to poke).
	 */
	private GetMovable( entityId: number ): BodyEntry | undefined {
		const body = this._entities.get( entityId );

		return body && body.bodyType !== PhysBodyType.Static ? body : undefined;
	}

	private SpawnBody( command: SpawnCommand ): void {
		if ( this._entities.has( command.entityId ) ) {
			this.RemoveBody( command.entityId );
		}

		const shape = this.ResolveShape( command.shape, command.mass ?? 1 );
		const renderTransform = command.transform;
		if ( this._legacyGameCoordinates ) {
			const transform: FlatTransform = [...command.transform];
			RotateColliderPose( transform, 0, true );
			command = { ...command, transform };
		}
		if ( this._zUp && command.bodyType === PhysBodyType.Kinematic && shape.capsule ) {
			const [x, y, z] = command.transform;
			command = { ...command, transform: [x, y, z, Math.SQRT1_2, 0, 0, Math.SQRT1_2] };
		}
		const handle = this.AddBridgeBody(
			command,
			shape.id,
			PhysicsWorld.CentroidPosition(
				command.transform,
				shape.centroidOffset,
			),
		);

		const entry: BodyEntry = {
			renderIndex: -1,
			entityId: command.entityId,
			handle,
			bodyType: command.bodyType,
			centroidOffset: shape.centroidOffset,
			reach: shape.reach,
		};

		if ( this.RenderPoses && command.bodyType === PhysBodyType.Dynamic
			&& command.renderSlot !== undefined && command.renderSlot >= 0
			&& command.renderVersion !== undefined
			&& command.renderVersion > 0 ) {
			entry.renderIndex = this.RenderPoses.Add(
				command.renderSlot, command.entityId, command.renderVersion,
				renderTransform,
			);
		}
		this._entities.set( command.entityId, entry );
		if ( command.bodyType !== PhysBodyType.Static ) {
			this._bodyIdToEntity.set( handle, entry );
		}
		if ( command.bodyType === PhysBodyType.Kinematic && shape.capsule ) {
			this.RegisterCharacter( entry, command.transform, shape.capsule );
		}
	}

	/**
	 * A hull's pose is that of its centroid: the source origin shifted by the
	 * (rotated) centroid offset.
	 */
	private static CentroidPosition(
		transform: FlatTransform,
		offset: Vec3Tuple,
	): Vec3Tuple {
		const [px, py, pz, qx, qy, qz, qw] = transform;
		const shift = Quat.FromTuple( [qx, qy, qz, qw] )
			.Rotate( Vec3.FromTuple( offset ) );

		return [px + shift.X, py + shift.Y, pz + shift.Z];
	}

	private AddBridgeBody(
		command: SpawnCommand,
		shapeId: number,
		[x, y, z]: Vec3Tuple,
	): number {
		const [, , , qx, qy, qz, qw] = command.transform;
		// layer/mask are C# `int`: the JS<->.NET marshaller asserts on anything
		// outside int32, so 0xffffffff (4294967295) must be passed as -1 (`|
		// 0`).
		const layer = command.layer | 0;
		const mask = command.mask | 0;

		switch ( command.bodyType ) {
			case PhysBodyType.Dynamic:
				return this._bridge.AddDynamicBody(
					shapeId, x, y, z, qx, qy, qz, qw, command.mass ?? 1,
					layer, mask, command.entityId, command.objectKind,
					command.continuousDetection ?? false,
				);
			case PhysBodyType.Kinematic:
				return this._bridge.AddKinematicBody(
					shapeId,
					x,
					y,
					z,
					qx,
					qy,
					qz,
					qw,
					layer,
					mask,
					command.entityId,
					command.objectKind,
				);
			case PhysBodyType.Static:
				return this._bridge.AddStaticBody(
					shapeId,
					x,
					y,
					z,
					qx,
					qy,
					qz,
					qw,
					layer,
					mask,
					command.entityId,
					command.objectKind,
				);
		}
	}

	private RegisterCharacter(
		entry: BodyEntry,
		transform: FlatTransform,
		capsule: { radius: number; cylinderLength: number; },
	): void {
		this._characters.set( entry.entityId, {
			entity: entry,
			position: [transform[0], transform[1], transform[2]],
			radius: capsule.radius,
			cylinderLength: capsule.cylinderLength,
			controlled: false,
			pending: null,
			isOnFloor: false,
			floorNormal: this._zUp ? [0, 0, 1] : [0, 1, 0],
			groundEntityId: 0,
			velocity: [0, 0, 0],
		} );
	}

	private RemoveBody( entityId: number ): void {
		const body = this._entities.get( entityId );

		if ( !body ) {
			return;
		}

		if ( body.renderIndex >= 0 ) {
			const moved = this.RenderPoses!.Remove( body.renderIndex );

			if ( moved >= 0 ) {
				this._entities.get( moved )!.renderIndex = body.renderIndex;
			}
		}
		if ( body.bodyType === PhysBodyType.Static ) {
			this._bridge.RemoveStatic( body.handle );
		} else {
			this._bridge.RemoveBody( body.handle );
			this._bodyIdToEntity.delete( body.handle );
		}
		this._entities.delete( entityId );
		this._characters.delete( entityId );
	}

	/**
	 * An entity's pose ([x, y, z, qx, qy, qz, qw] at `at` of `pose`) as its
	 * body's - the body sits at the shape's centroid - in a scratch array.
	 */
	private CentroidPose(
		body: BodyEntry,
		pose: ArrayLike<number>,
		at: number,
	): Float64Array {
		const out = this._centroidPose;
		const [vx, vy, vz] = body.centroidOffset;
		const qx = pose[at + 3]!;
		const qy = pose[at + 4]!;
		const qz = pose[at + 5]!;
		const qw = pose[at + 6]!;
		// the offset turned by the rotation: v + w t + q x t, t = 2 q x v
		const tx = 2 * ( qy * vz - qz * vy );
		const ty = 2 * ( qz * vx - qx * vz );
		const tz = 2 * ( qx * vy - qy * vx );

		out[0] = pose[at]! + vx + qw * tx + ( qy * tz - qz * ty );
		out[1] = pose[at + 1]! + vy + qw * ty + ( qz * tx - qx * tz );
		out[2] = pose[at + 2]! + vz + qw * tz + ( qx * ty - qy * tx );
		out[3] = qx;
		out[4] = qy;
		out[5] = qz;
		out[6] = qw;
		return out;
	}

	private readonly _centroidPose = new Float64Array( 7 );

	/**
	 * CSPhysics recomputes broad-phase bounds only for awake bodies: a pose
	 * written into a sleeping one moves it without finding new overlaps (a
	 * character that stood still and then walked through a coin never touched
	 * it).
	 */
	private SetPoseAwake(
		body: BodyEntry,
		px: number,
		py: number,
		pz: number,
		qx: number,
		qy: number,
		qz: number,
		qw: number,
	): void {
		this._bridge.SetAwakeState( body.handle, true );
		this._bridge.SetBodyPose( body.handle, px, py, pz, qx, qy, qz, qw );
	}

	//#endregion

	//#region Shapes

	private ResolveShape(
		shape: PhysicsShapeDescriptor,
		mass: number,
	): ShapeEntry {
		// Primitive shapes are cheap and immutable: one cached entry per
		// distinct descriptor. Hulls/meshes are effectively unique per call, so
		// caching them would only cost memory.
		const key = PhysicsWorld.ShapeKey( shape );

		if ( key !== null ) {
			const cached = this._shapeCache.get( key );

			if ( cached ) {
				return cached;
			}
		}

		let entry: ShapeEntry;

		switch ( shape.shape ) {
			case PhysShape.Box:
				entry = {
					id: this._bridge.AddBoxShape( ...shape.size ),
					centroidOffset: [0, 0, 0],
					reach: Math.hypot( ...shape.size ) / 2,
				};
				break;
			case PhysShape.Sphere:
				entry = {
					id: this._bridge.AddSphereShape( shape.radius ),
					centroidOffset: [0, 0, 0],
					reach: shape.radius,
				};
				break;
			case PhysShape.Capsule:
				entry = {
					id: this._bridge.AddCapsuleShape(
						shape.radius,
						shape.cylinderLength,
					),
					centroidOffset: [0, 0, 0],
					reach: shape.radius + shape.cylinderLength / 2,
					capsule: {
						radius: shape.radius,
						cylinderLength: shape.cylinderLength,
					},
				};
				break;
			case PhysShape.Cylinder:
				entry = {
					id: this._bridge.AddCylinderShape(
						shape.radius,
						shape.height,
					),
					centroidOffset: [0, 0, 0],
					reach: Math.hypot( shape.radius, shape.height / 2 ),
				};
				break;
			case PhysShape.ConvexHull: {
				const result = this._bridge.AddConvexHullShape(
					shape.points,
					mass,
				);
				entry = {
					id: result[0]!,
					centroidOffset: [result[1]!, result[2]!, result[3]!],
					reach: HullReach(
						shape.points,
						result[1]!,
						result[2]!,
						result[3]!,
					),
				};
				break;
			}
			case PhysShape.TriangleMesh:
				entry = {
					id: this._bridge.AddTriangleMeshShape(
						shape.vertices,
						...shape.scale,
					),
					centroidOffset: [0, 0, 0],
					reach: 0,
				};
				break;
		}

		if ( key !== null ) {
			this._shapeCache.set( key, entry );
		}
		return entry;
	}

	private static ShapeKey( shape: PhysicsShapeDescriptor ): string | null {
		switch ( shape.shape ) {
			case PhysShape.Box: return `box:${ shape.size.join( "," ) }`;
			case PhysShape.Sphere: return `sphere:${ shape.radius }`;
			case PhysShape.Capsule:
				return `capsule:${ shape.radius }:${ shape.cylinderLength }`;
			case PhysShape.Cylinder:
				return `cylinder:${ shape.radius }:${ shape.height }`;
			case PhysShape.ConvexHull:
			case PhysShape.TriangleMesh:
				return null;
		}
	}

	//#endregion

	//#region Queries

	/**
	 * A query of a batch (its fields at `at`: id, type, then the type's),
	 * answered into the batch's answers (QUERY_RESULT_STRIDE doubles each).
	 */
	private RunQuery( d: Float64Array, at: number ): void {
		const answer = this.NextAnswer( d[at]! );
		const answers = this._answers;
		const q = at + 2;

		switch ( d[at + 1] as PhysQueryType ) {
			case PhysQueryType.SweepSphere: {
				const exclude = Number.isNaN( d[q + 10] )
					? 0
					: this.GetMovable( d[q + 10]! )?.handle ?? 0;
				this._bridge.SweepSphereCast(
					d[q]!, d[q + 1]!, d[q + 2]!, d[q + 3]!, d[q + 4]!,
					d[q + 5]!,
					d[q + 6]!, d[q + 7]!, d[q + 8]! | 0, d[q + 9]! | 0, exclude,
				);
				const r = this._bridge.QueryResult();

				// [hit, position, point, normal, distance, hitEntityId]
				for ( let k = 0; k < 12; k++ ) {
					answers[answer + 1 + k] = r[k]!;
				}
				break;
			}
			case PhysQueryType.SweepProjectile: {
				const self = this.GetMovable( d[q]! );

				if ( !self ) {
					// no hit: where it is, the normal up
					answers[answer + 2] = d[q + 1]!;
					answers[answer + 3] = d[q + 2]!;
					answers[answer + 4] = d[q + 3]!;
					answers[answer + ( this._zUp ? 10 : 9 )] = 1;
					break;
				}
				this._bridge.SweepProjectile(
					self.handle, d[q + 1]!, d[q + 2]!, d[q + 3]!, d[q + 4]!,
					d[q + 5]!, d[q + 6]!, d[q + 7]!, d[q + 8]!, d[q + 9]! | 0,
					d[q + 10]! | 0,
				);
				const r = this._bridge.QueryResult();

				// [hit, position, point, normal, hitEntityId]
				for ( let k = 0; k < 10; k++ ) {
					answers[answer + 1 + k] = r[k]!;
				}
				answers[answer + 12] = r[10]!;
				break;
			}
			case PhysQueryType.AwakeState: {
				const body = this.GetMovable( d[q]! );

				answers[answer + 1] = body
					&& this._bridge.GetAwakeState( body.handle )
					? 1
					: 0;
				break;
			}
		}
		if ( this._legacyGameCoordinates && d[at + 1] !== PhysQueryType.AwakeState ) {
			for ( const offset of [2, 5, 8] ) RotateBasis( answers, answer + offset, false );
		}
	}

	/** Room for one more answer, zeroed, with its query id; its start. */
	private NextAnswer( queryId: number ): number {
		const at = this._answerCount * QUERY_RESULT_STRIDE;

		if ( at + QUERY_RESULT_STRIDE > this._answers.length ) {
			const grown = new Float64Array( this._answers.length * 2 );

			grown.set( this._answers );
			this._answers = grown;
		}
		this._answers.fill( 0, at, at + QUERY_RESULT_STRIDE );
		this._answers[at] = queryId;
		this._answerCount++;
		return at;
	}

	/** The answers of the batch being applied (sent at its end). */
	private _answers = new Float64Array( 16 * QUERY_RESULT_STRIDE );

	private _answerCount = 0;

	/** Answer buffers the game logic read and gave back. */
	private readonly _answerPool = new BufferPool( 8, 1024 );

	/** Answer buffers back from the game logic, for the next ones. */
	public ReturnAnswerBuffers( buffers: readonly ArrayBuffer[] ): void {
		this._answerPool.ReturnAll( buffers );
	}

	//#endregion

	//#region Stepping

	/**
	 * Advances the simulation by one fixed step and packages the results for
	 * the caller to post.
	 */
	public Step( dt: number ): PhysicsStepOutput {
		this.MoveCharacters( dt );

		const flat = ReadView( this._bridge.Step( dt ) );
		this.ReadControlledCharacters();
		const step = this._stepIndex++;
		const { bodies, bodyCount } = this.PackBodies( flat );
		const { characters, characterCount } = this.PackCharacters();

		const result: PhysicsStepOutput = {
			step,
			renderVersion: this._renderVersion,
			bodyCount,
			bodies: bodies.buffer,
			characterCount,
			characters: characters.buffer,
			overlaps: this.PackOverlaps(),
		};

		if ( this._sdfStateChanged ) {
			result.sdfState = this._sdfState;
			this._sdfStateChanged = false;
		}
		return result;
	}

	/**
	 * Where the last step's time went in the physics, in ms by part
	 * (StepPhaseNames): for the perf stand.
	 */
	public ReadStepPhases(): Float64Array {
		return ReadView( this._bridge.GetStepPhases() );
	}

	/**
	 * Snapshot buffers the game logic read and gave back, for the next steps
	 * (a few are kept, the larger ones): a step makes nothing new once the
	 * pool has them.
	 */
	public ReturnBuffers( buffers: ArrayBuffer[] ): void {
		this._pool.ReturnAll( buffers );
	}

	private readonly _pool = new BufferPool( SnapshotPoolSize, 1024 );

	private PackBodies( flat: ArrayLike<number> ): {
		bodies: Float64Array<ArrayBuffer>;
		bodyCount: number;
	} {
		const length = FMath.Floor( flat.length / BODY_STRIDE ) * BODY_STRIDE;
		const bodies = new Float64Array( this._pool.Take( length * 8 ) );
		let bodyCount = 0;

		for ( let i = 0; i + BODY_STRIDE - 1 < flat.length; i += BODY_STRIDE ) {
			const entry = this._bodyIdToEntity.get( flat[i]! );

			if ( !entry ) {
				continue;
			} // never forward a dangling id

			const base = bodyCount * BODY_STRIDE;
			bodies[base] = entry.entityId;
			for ( let k = 1; k < BODY_STRIDE; k++ ) {
				bodies[base + k] = flat[i + k]!;
			}

			// Characters report their own authoritative position (see
			// CharacterEntry.position), not the integrated pose.
			const character = this._characters.get( entry.entityId );

			if ( character ) {
				bodies.set( character.position, base + 1 );
			} else {
				PhysicsWorld.EntityOrigin( entry, bodies, base );
			}
			if ( this._legacyGameCoordinates ) {
				RotateColliderPose( bodies, base + 1, false );
				RotateBasis( bodies, base + 8, false );
				RotateBasis( bodies, base + 11, false );
			}
			if ( entry.renderIndex >= 0 ) {
				this.RenderPoses!.WritePose(
					entry.renderIndex,
					bodies,
					base + 1,
				);
			}
			bodyCount++;
		}
		return { bodies, bodyCount };
	}

	/**
	 * Undoes the hull centroid shift in place (at `base`: id, position,
	 * orientation), so the entity's origin stays where its source shape was.
	 */
	private static EntityOrigin(
		entry: BodyEntry,
		pose: Float64Array,
		base: number,
	): void {
		const [ ox, oy, oz ] = entry.centroidOffset;

		if ( ox === 0 && oy === 0 && oz === 0 ) {
			return;
		}
		const x = pose[base + 4]!;
		const y = pose[base + 5]!;
		const z = pose[base + 6]!;
		const w = pose[base + 7]!;
		// the offset rotated by the orientation (v + 2w(q x v) + 2q x (q x v))
		const tx = 2 * ( y * oz - z * oy );
		const ty = 2 * ( z * ox - x * oz );
		const tz = 2 * ( x * oy - y * ox );

		const px = pose[base + 1]!;
		const py = pose[base + 2]!;
		const pz = pose[base + 3]!;

		pose[base + 1] = px - ( ox + w * tx + ( y * tz - z * ty ) );
		pose[base + 2] = py - ( oy + w * ty + ( z * tx - x * tz ) );
		pose[base + 3] = pz - ( oz + w * tz + ( x * ty - y * tx ) );
	}

	private PackCharacters(): {
		characters: Float64Array<ArrayBuffer>;
		characterCount: number;
	} {
		const characters = new Float64Array( this._pool.Take(
			this._characters.size * CHARACTER_STRIDE * 8,
		) );
		let characterCount = 0;

		for ( const [entityId, c] of this._characters ) {
			const base = characterCount * CHARACTER_STRIDE;

			characters[base] = entityId;
			characters[base + 1] = c.isOnFloor ? 1 : 0;
			characters.set( c.floorNormal, base + 2 );
			characters[base + 5] = c.groundEntityId;
			characters.set( c.velocity, base + 6 );
			if ( this._legacyGameCoordinates ) {
				RotateBasis( characters, base + 2, false );
				RotateBasis( characters, base + 6, false );
			}
			characterCount++;
		}
		return { characters, characterCount };
	}

	private PackOverlaps(): Int32Array<ArrayBuffer> | null {
		const events = ReadView( this._bridge.GetLastOverlapEvents() );

		// slice() gave a copy of its own: it can be transferred as it is.
		return events.length > 0 ? events : null;
	}

	/**
	 * Engine-side half of Godot CharacterBody3D wrapper.MoveAndSlide: carry
	 * along whatever we stood on last tick, run the collide-and-slide sweep,
	 * write the resulting pose + velocity back to the kinematic body so dynamic
	 * bodies still see and get pushed by the character.
	 */
	private MoveCharacters( dt: number ): void {
		for ( const character of this._characters.values() ) {
			const command = character.pending;

			if ( !command || character.controlled ) {
				continue;
			}
			character.pending = null;

			const body = character.entity;
			let [px, py, pz] = character.position;

			// Carry: MoveCharacter is a pure sweep query against wherever
			// things are *right now* - it has no notion of "the floor moved
			// since last tick, bring me with it". So if we were standing on
			// something that can move, ride along with its velocity before
			// sweeping this tick's own input velocity.
			if ( character.isOnFloor && character.groundEntityId !== 0 ) {
				const ground = this._entities.get( character.groundEntityId );

				if ( ground && ground.bodyType !== PhysBodyType.Static ) {
					const v = this._bridge.GetLinearVelocity( ground.handle );
					px += v[0]! * dt;
					py += v[1]! * dt;
					pz += v[2]! * dt;
				}
			}

			const o = command.options;
			const r = this._bridge.MoveCharacter(
				body.handle, px, py, pz, ...command.velocity, dt,
				character.radius, character.cylinderLength,
				command.layer | 0, command.mask | 0,
				o.maxSlideIterations, o.skinWidth, o.maxFloorAngleDegrees,
				o.floorProbeDistance,
			);

			character.isOnFloor = r[3] === 1;
			character.floorNormal = [r[4]!, r[5]!, r[6]!];
			character.groundEntityId = r[7]!;
			character.velocity = [r[8]!, r[9]!, r[10]!];

			character.position = [r[0]!, r[1]!, r[2]!];
			const pitch = this._zUp ? Math.SQRT1_2 : 0;
			this.SetPoseAwake( body, r[0]!, r[1]!, r[2]!, pitch, 0, 0, this._zUp ? pitch : 1 );
			this._bridge.SetLinearVelocity(
				body.handle,
				...( dt > 0 ? character.velocity : ( [0, 0, 0] as Tuple3 ) ),
			);
		}
	}

	//#endregion
}

/** An SDF chunk in the physics. */
interface SdfChunkEntry {
	staticId: number;
	shapeId: number;
	layer: number;
	mask: number;
	ownerId: number;
	rotateFromLegacy: boolean;
	positionBits: Uint32Array;
	indices: Uint16Array;
}

/** A "chunks" message of the SDF worker and how many of its chunks wait. */
interface SdfMessageEntry {
	epoch: number;
	waiting: number;
}

/** How far a hull's points reach from its centroid. */
function HullReach(
	points: number[],
	cx: number,
	cy: number,
	cz: number,
): number {
	let reach = 0;

	for ( let i = 0; i + 2 < points.length; i += 3 ) {
		reach = Math.max(
			reach,
			Math.hypot(
				points[i]! - cx,
				points[i + 1]! - cy,
				points[i + 2]! - cz,
			),
		);
	}
	return reach;
}
