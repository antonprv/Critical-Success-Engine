// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { SdfPhysicsChunk, SdfToPhysics } from "@cse/sdf";
import { Logger } from "../../Logging/Logger";
import { Quat } from "../../Engine/Math/Quat";
import { Vec3, type Vec3Tuple } from "../../Engine/Math/Vec3";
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
	PhysicsQuery,
	PhysicsQueryResult,
	PhysicsShapeDescriptor,
	PhysicsToGameLogicMessage,
	PhysicsWorldSettingsDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
	type FlatTransform,
} from "../Protocol/TransformProtocol";
import { ReadView, type PhysicsBridgeExports } from "./PhysicsBridgeContract";

type Tuple3 = [number, number, number];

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
	bodyCount: number;
	bodies: ArrayBuffer;
	characterCount: number;
	characters: ArrayBuffer;
	overlaps: Int32Array<ArrayBuffer> | null;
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

	public constructor( bridge: PhysicsBridgeExports ) {
		this._bridge = bridge;
	}

	public get StepIndex(): number {
		return this._stepIndex;
	}

	//#region World lifecycle

	public CreateWorld( settings: PhysicsWorldSettingsDescriptor ): void {
		const [gx, gy, gz] = settings.gravity;
		this._bridge.CreateWorld(
			gx, gy, gz,
			settings.velocityIterations ?? 8,
			settings.substeps ?? 1,
			false, // single-threaded wasm build - see PhysicsBridge.CreateWorld
			settings.frictionCoefficient ?? 0.8,
			settings.maximumRecoveryVelocity ?? 2,
		);

		this._entities.clear();
		this._bodyIdToEntity.clear();
		this._characters.clear();
		this._shapeCache.clear();
		this._sdfChunks.clear();
		this.DropSdfQueue();
		this.OnSdfReset?.();
	}

	/**
	 * A message from the SDF worker: a new scene drops the old one's chunks;
	 * chunks of an older scene still on their way are ignored. New chunks and
	 * removed ones go in at once (nothing falls where the ground is coming);
	 * rebuilt ones wait for ApplySdf.
	 */
	public HandleSdf( message: SdfToPhysics ): void {
		if ( message.Type === "begin" ) {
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
			if ( this._sdfChunks.has( chunk.Key ) ) {
				this._sdfQueued.set( chunk.Key, { chunk, message: entry } );
				entry.waiting++;
			} else {
				this.SetSdfChunk( this.SdfCommand( chunk ) );
			}
		}
		this._sdfMessages.push( entry );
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
			this.SetSdfChunk( this.SdfCommand( queued.chunk ) );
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
	 * `reply` receives anything that has to travel back immediately (query
	 * results, sync acks).
	 */
	public ApplyCommands(
		commands: PhysicsCommand[],
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		for ( const command of commands ) {
			try {
				this.ApplyCommand( command, reply );
			} catch ( error ) {
				Logger.LogException(
					error,
					`[PhysicsWorld] command ${ String( command.operation ) } `
						+ "failed:",
				);
			}
		}
	}

	private ApplyCommand(
		command: PhysicsCommand,
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		switch ( command.operation ) {
			case PhysOpType.SpawnBody:
				this.SpawnBody( command );
				break;
			case PhysOpType.RemoveBody:
				this.RemoveBody( command.entityId );
				break;
			case PhysOpType.SetPose:
				this.Teleport( command.entityId, command.transform );
				break;
			case PhysOpType.SetKinematicTarget: {
				const body = this.GetMovable( command.entityId );

				// the physics queues it and moves the body there, a step
				// each, with the velocity that takes it there
				if ( body ) {
					const [px, py, pz, qx, qy, qz, qw] = this.CentroidPose(
						body,
						command.transform,
					);
					this._bridge.SetKinematicTarget(
						body.handle, px, py, pz, qx, qy, qz, qw,
					);
				}
				break;
			}
			case PhysOpType.SetLinearVelocity:
				this.WithAwakeBody(
					command.entityId,
					( handle ) => this._bridge.SetLinearVelocity(
						handle,
						...command.velocity,
					),
				);
				break;
			case PhysOpType.SetAngularVelocity:
				this.WithAwakeBody(
					command.entityId,
					( handle ) => this._bridge.SetAngularVelocity(
						handle,
						...command.velocity,
					),
				);
				break;
			case PhysOpType.ApplyImpulse:
				this.WithAwakeBody(
					command.entityId,
					( handle ) => this._bridge.ApplyImpulse(
						handle,
						...command.impulse,
						...command.offset,
					),
				);
				break;
			case PhysOpType.SetAwake: {
				const body = this.GetMovable( command.entityId );

				if ( body ) {
					this._bridge.SetAwakeState( body.handle, command.awake );
				}
				break;
			}
			case PhysOpType.MoveCharacter:
				this.QueueCharacterMove( command );
				break;
			case PhysOpType.SetCharacterMover:
				this.SetCharacterMover( command.entityId, command.mover );
				break;
			case PhysOpType.CharacterIntent: {
				const character = this._characters.get( command.entityId );

				if ( character?.controlled ) {
					this._bridge.SetCharacterIntent(
						character.entity.handle, ...command.wish, command.jump,
						command.noclip, command.noclipSpeed,
						command.velocity !== undefined,
						...( command.velocity ?? ( [0, 0, 0] as Tuple3 ) ),
					);
				}
				break;
			}
			case PhysOpType.Query:
				reply(
					{
						state: PhysState.QueryResult,
						queryId: command.queryId,
						result: this.RunQuery( command.query ),
					},
				);
				break;
			case PhysOpType.ResetWorld:
				this.CreateWorld( command.settings );
				break;
			case PhysOpType.Sync:
				reply( { state: PhysState.SyncAck, token: command.token } );
				break;
			case PhysOpType.SdfChunk:
				this.SetSdfChunk( command );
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
	): void {
		const { positions, indices } = command;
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

		const shapeId = this._bridge.AddIndexedMeshShape(
			positions.byteLength,
			indices.byteLength,
		);
		const chunk = this._sdfChunks.get( command.key );

		if ( shapeId === 0 ) {
			this.RemoveSdfChunk( command.key );
			return;
		}

		if ( chunk ) {
			this._bridge.SetStaticShape( chunk.staticId, shapeId );
			this._bridge.RemoveShape( chunk.shapeId );
			chunk.shapeId = shapeId;
		} else {
			this._sdfChunks.set( command.key, {
				shapeId,
				staticId: this._bridge.AddStaticBody(
					shapeId,
					0,
					0,
					0,
					0,
					0,
					0,
					1,
					command.layer,
					command.mask,
					command.ownerId,
					PhysObjectKind.Solid,
				),
			} );
		}
		// a surface that came back (a moving hole gone by) may be over bodies
		// lying where it was open: under its triangles - they face outwards
		// only - they would fall through; the physics pushes them up out of it
		this._bridge.SurfaceChanged(
			this._sdfChunks.get( command.key )!.staticId,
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

	private Teleport( entityId: number, transform: FlatTransform ): void {
		const body = this.GetMovable( entityId );

		if ( !body ) {
			return;
		}
		this.WritePose( body, transform );

		const character = this._characters.get( entityId );

		if ( character ) {
			character.position = [transform[0], transform[1], transform[2]];
		}
	}

	/**
	 * CSPhysics puts resting bodies to sleep and ignores velocity writes while
	 * they sleep, so wake the body first.
	 */
	private WithAwakeBody(
		entityId: number,
		write: ( handle: number ) => void,
	): void {
		const body = this.GetMovable( entityId );

		if ( !body ) {
			return;
		}
		this._bridge.SetAwakeState( body.handle, true );
		write( body.handle );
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

	private QueueCharacterMove(
		command: Extract<
			PhysicsCommand,
			{ operation: PhysOpType.MoveCharacter; }
		>,
	): void {
		const character = this._characters.get( command.entityId );

		if ( !character ) {
			return;
		}
		character.pending = {
			velocity: command.velocity,
			layer: command.layer,
			mask: command.mask,
			options: { ...DefaultCharacterOptions, ...command.options },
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
		const handle = this.AddBridgeBody(
			command,
			shape.id,
			PhysicsWorld.CentroidPosition(
				command.transform,
				shape.centroidOffset,
			),
		);

		const entry: BodyEntry = {
			entityId: command.entityId,
			handle,
			bodyType: command.bodyType,
			centroidOffset: shape.centroidOffset,
			reach: shape.reach,
		};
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
			floorNormal: [0, 1, 0],
			groundEntityId: 0,
			velocity: [0, 0, 0],
		} );
	}

	private RemoveBody( entityId: number ): void {
		const body = this._entities.get( entityId );

		if ( !body ) {
			return;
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

	private WritePose( body: BodyEntry, transform: FlatTransform ): void {
		const [px, py, pz, qx, qy, qz, qw] = this.CentroidPose(
			body,
			transform,
		);
		this.SetPoseAwake( body, px, py, pz, qx, qy, qz, qw );
	}

	/**
	 * An entity's pose as its body's: the body sits at the shape's centroid.
	 */
	private CentroidPose(
		body: BodyEntry,
		transform: FlatTransform,
	): FlatTransform {
		const [px, py, pz, qx, qy, qz, qw] = transform;
		const worldOffset = Quat.FromTuple( [qx, qy, qz, qw] )
			.Rotate( Vec3.FromTuple( body.centroidOffset ) );

		return [
			px + worldOffset.X,
			py + worldOffset.Y,
			pz + worldOffset.Z,
			qx,
			qy,
			qz,
			qw,
		];
	}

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

	private RunQuery( query: PhysicsQuery ): PhysicsQueryResult {
		switch ( query.type ) {
			case PhysQueryType.SweepSphere: {
				const exclude = query.excludeEntityId !== undefined
					? this.GetMovable( query.excludeEntityId )?.handle ?? 0
					: 0;
				const r = this._bridge.SweepSphereCast(
					...query.origin, ...query.direction, query.maxDistance,
					query.radius,
					query.layer | 0, query.mask | 0, exclude,
				);

				return {
					...PhysicsWorld.ReadSweepHit( r ),
					distance: r[10]!,
					hitEntityId: r[11]!,
				};
			}
			case PhysQueryType.SweepProjectile: {
				const self = this.GetMovable( query.entityId );

				if ( !self ) {
					return {
						hit: false,
						position: query.position,
						point: [0, 0, 0],
						normal: [0, 1, 0],
						hitEntityId: 0,
					};
				}
				const r = this._bridge.SweepProjectile(
					self.handle, ...query.position, ...query.velocity, query.dt,
					query.radius, query.layer | 0, query.mask | 0,
				);

				return {
					...PhysicsWorld.ReadSweepHit( r ),
					hitEntityId: r[10]!,
				};
			}
			case PhysQueryType.AwakeState: {
				const body = this.GetMovable( query.entityId );

				return {
					awake: body
						? this._bridge.GetAwakeState( body.handle )
						: false,
				};
			}
		}
	}

	/**
	 * The layout both sweeps start with: [hit, position xyz, point xyz, normal
	 * xyz, ...].
	 */
	private static ReadSweepHit( r: ArrayLike<number> ): {
		hit: boolean;
		position: Vec3Tuple;
		point: Vec3Tuple;
		normal: Vec3Tuple;
	} {
		return {
			hit: r[0] === 1,
			position: [r[1]!, r[2]!, r[3]!],
			point: [r[4]!, r[5]!, r[6]!],
			normal: [r[7]!, r[8]!, r[9]!],
		};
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

		return {
			step,
			bodyCount,
			bodies: bodies.buffer,
			characterCount,
			characters: characters.buffer,
			overlaps: this.PackOverlaps(),
		};
	}

	/**
	 * Where the last step's time went in the physics, in ms by part
	 * (StepPhaseNames): for the perf stand.
	 */
	public ReadStepPhases(): Float64Array {
		return ReadView( this._bridge.GetStepPhases() );
	}

	/**
	 * A buffer of at least `bytes` for a step's snapshot: one the game logic
	 * gave back (ReturnBuffers), else a new one (with room to grow). A step
	 * makes nothing new once the pool has them.
	 */
	private TakeBuffer( bytes: number ): ArrayBuffer {
		const pool = this._pool;

		for ( let i = pool.length - 1; i >= 0; i-- ) {
			if ( pool[i]!.byteLength >= bytes ) {
				return pool.splice( i, 1 )[0]!;
			}
		}
		return new ArrayBuffer( FMath.Max( bytes * 2, 1024 ) );
	}

	/**
	 * Snapshot buffers the game logic read and gave back, for the next steps
	 * (a few are kept, the larger ones).
	 */
	public ReturnBuffers( buffers: ArrayBuffer[] ): void {
		const pool = this._pool;

		pool.push( ...buffers );
		if ( pool.length > SnapshotPoolSize ) {
			pool.sort( ( a, b ) => b.byteLength - a.byteLength );
			pool.length = SnapshotPoolSize;
		}
	}

	private readonly _pool: ArrayBuffer[] = [];

	private PackBodies( flat: ArrayLike<number> ): {
		bodies: Float64Array<ArrayBuffer>;
		bodyCount: number;
	} {
		const length = FMath.Floor( flat.length / BODY_STRIDE ) * BODY_STRIDE;
		const bodies = new Float64Array( this.TakeBuffer( length * 8 ) );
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
		const characters = new Float64Array( this.TakeBuffer(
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
			this.SetPoseAwake( body, r[0]!, r[1]!, r[2]!, 0, 0, 0, 1 );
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
