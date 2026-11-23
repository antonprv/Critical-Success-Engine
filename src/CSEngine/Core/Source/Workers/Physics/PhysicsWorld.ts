// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	SdfAppliedState, SdfPhysicsChunk, SdfToPhysics,
} from "@cse/sdf";
import { Logger } from "../../Logging/Logger";
import { LegacyToBlenderVector } from "../../Engine/Math/WorldBasis";
import {
	PhysObjectKind,
	PhysOpType,
} from "../Common/CommonEnums";
import type {
	PhysicsCommand,
	PhysicsToGameLogicMessage,
	PhysicsWorldSettingsDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import { ReadView, type PhysicsBridgeExports } from "./PhysicsBridgeContract";
import { PhysicsBodies, type BodyEntry } from "./PhysicsBodies";
import { PhysicsCharacters } from "./PhysicsCharacters";
import { PhysicsCommandDispatcher } from "./PhysicsCommandDispatcher";
import { PhysicsQueries } from "./PhysicsQueries";
import { PhysicsRenderPoseStore } from "./PhysicsRenderPoseStore";
import { PhysicsSdfQueue } from "./PhysicsSdfQueue";
import { PhysicsStepRows } from "./PhysicsStepRows";
import { PhysicsStepSnapshots } from "./PhysicsStepSnapshots";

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

	private readonly _bodies: PhysicsBodies;

	private readonly _characters: PhysicsCharacters<BodyEntry>;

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

	/** Rebuilt chunks and the messages that are waiting on them. */
	private readonly _sdfQueue = new PhysicsSdfQueue();

	private readonly _queries: PhysicsQueries;

	private readonly _commands: PhysicsCommandDispatcher;

	private readonly _snapshots = new PhysicsStepSnapshots();

	private readonly _rows = new PhysicsStepRows( this._snapshots );

	private _stepIndex = 0;

	private _renderVersion = 0;

	public readonly RenderPoses: PhysicsRenderPoseStore | null;

	public constructor( bridge: PhysicsBridgeExports, renderPoses = false ) {
		this._bridge = bridge;
		this.RenderPoses = renderPoses ? new PhysicsRenderPoseStore() : null;
		this._bodies = new PhysicsBodies( bridge, this.RenderPoses );
		this._queries = new PhysicsQueries(
			bridge, ( entityId ) => this._bodies.GetMovable( entityId )?.handle,
		);
		this._characters = new PhysicsCharacters(
			bridge, this._bodies.Entities, this._bodies.ByHandle,
			( body, x, y, z, qx, qy, qz, qw ) => this._bodies.SetPoseAwake(
				body, x, y, z, qx, qy, qz, qw,
			),
		);
		this._commands = new PhysicsCommandDispatcher(
			this._bodies, this._characters, this._queries,
			{
				IsZUp: () => this._zUp,
				UsesLegacyCoordinates: () => this._legacyGameCoordinates,
				CreateWorld: ( settings ) => this.CreateWorld( settings ),
				SetSdfChunk: ( command, rotation ) =>
					this.SetSdfChunk( command, rotation ),
				RemoveSdfChunk: ( key ) => this.RemoveSdfChunk( key ),
				AdvanceRenderVersion: ( version ) => {
					this._renderVersion = Math.max( this._renderVersion, version );
				},
			},
		);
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

		this._renderVersion = 0;
		this._bodies.Clear();
		this._characters.Clear();
		this._sdfChunks.clear();
		this._sdfState = null;
		this._sdfStateChanged = true;
		this._sdfQueue.Drop();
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
			this._sdfQueue.Drop();
			for ( const key of [ ...this._sdfChunks.keys() ] ) {
				this.RemoveSdfChunk( key );
			}
			return;
		}
		if ( message.Epoch !== this._sdfEpoch ) {
			this._sdfQueue.Ignore( message.Epoch );
			return;
		}

		const entry = this._sdfQueue.Open( message.Epoch );

		for ( const key of message.Removed ) {
			this._sdfQueue.Supersede( key );
			this.RemoveSdfChunk( key );
		}
		for ( const chunk of message.Built ) {
			this._sdfQueue.Supersede( chunk.Key );
			if ( !message.Atomic && this._sdfChunks.has( chunk.Key ) ) {
				this._sdfQueue.Enqueue( entry, chunk );
			} else {
				this.SetStreamedSdfChunk( chunk );
			}
		}
		if ( message.Atomic ) {
			const state = message.DynamicState;

			this._sdfState = state ? {
				Epoch: message.Epoch, Version: state.Version,
				Ids: state.Ids.slice(), Data: state.Data.slice(),
			} : null;
			this._sdfStateChanged = true;
		}
		this._sdfQueue.Close( entry );
	}

	/**
	 * Swaps waiting rebuilt chunks in, oldest first, until `deadline`
	 * (performance.now()) - at least one, so they never stall.
	 */
	public ApplySdf( deadline: number ): void {
		this._sdfQueue.Apply( deadline, ( chunk ) => {
			this.SetStreamedSdfChunk( chunk );
		} );
	}

	/** Rebuilt chunks waiting for ApplySdf. */
	public get SdfQueued(): number {
		return this._sdfQueue.Count;
	}

	/**
	 * The epochs of the "chunks" messages now all in, oldest first: the SDF
	 * worker is told each (it paces moving edits' chunks by them).
	 */
	public TakeSdfTaken(): number[] {
		return this._sdfQueue.Take();
	}

	private SetStreamedSdfChunk( chunk: SdfPhysicsChunk ): void {
		const rotation = Number( this._zUp ) - Number( chunk.Basis === "blender" );
		this.SetSdfChunk( {
			operation: PhysOpType.SdfChunk,
			key: chunk.Key,
			positions: chunk.Positions,
			indices: chunk.Indices,
			layer: this._sdfLayer,
			mask: this._sdfMask,
			ownerId: 0,
		}, rotation );
	}

	//#endregion

	//#region Commands

	public ApplyCommands(
		commands: PhysicsCommand[],
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		this._commands.ApplyCommands( commands, reply );
	}

	public ApplyBatch(
		data: Float64Array,
		length: number,
		objects: readonly PhysicsCommand[] | null,
		reply: ( message: PhysicsToGameLogicMessage ) => void,
	): void {
		this._commands.ApplyBatch( data, length, objects, reply );
	}

	//#endregion

	/**
	 * Adds an SDF chunk, or swaps a rebuilt one in place (the static keeps
	 * its id, bodies resting on it wake up) and frees the old mesh.
	 */
	private SetSdfChunk(
		command: Extract<PhysicsCommand, { operation: PhysOpType.SdfChunk; }>,
		// Signed quarter turns about X from the geometry's basis to the solver.
		rotation = 0,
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
			&& chunk.rotation === rotation;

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
				rotation * Math.SQRT1_2, 0, 0, rotation ? Math.SQRT1_2 : 1,
				layer, mask, command.ownerId, PhysObjectKind.Solid,
			);
		}
		if ( chunk && !sameGeometry ) {
			this._bridge.RemoveShape( chunk.shapeId );
		}
		this._sdfChunks.set( command.key, {
			staticId, shapeId, layer, mask, ownerId: command.ownerId, rotation,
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

	//#endregion

	/** Answer buffers back from the game logic, for the next ones. */
	public ReturnAnswerBuffers( buffers: readonly ArrayBuffer[] ): void {
		this._queries.ReturnAnswerBuffers( buffers );
	}

	//#region Stepping

	/**
	 * Advances the simulation by one fixed step and packages the results for
	 * the caller to post.
	 */
	public Step( dt: number ): PhysicsStepOutput {
		this._characters.MoveCharacters( dt, this._zUp );

		const flat = ReadView( this._bridge.Step( dt ) );
		this._characters.ReadControlledCharacters();
		const step = this._stepIndex++;
		const { bodies, bodyCount } = this._rows.PackBodies(
			flat,
			this._bodies.ByHandle,
			this._characters.Entries,
			this._legacyGameCoordinates,
			this.RenderPoses,
		);
		const { characters, characterCount } = this._rows.PackCharacters(
			this._characters.Entries,
			this._legacyGameCoordinates,
		);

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
		this._snapshots.Return( buffers );
	}

	private PackOverlaps(): Int32Array<ArrayBuffer> | null {
		const events = ReadView( this._bridge.GetLastOverlapEvents() );

		// slice() gave a copy of its own: it can be transferred as it is.
		return events.length > 0 ? events : null;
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
	rotation: number;
	positionBits: Uint32Array;
	indices: Uint16Array;
}
