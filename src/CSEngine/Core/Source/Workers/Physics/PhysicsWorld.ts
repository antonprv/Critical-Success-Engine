// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FSdfAppliedState, FSdfToPhysics,
} from "@cse/sdf";
import { CSLogger } from "../../Logging/Logger";
import { LegacyToBlenderVector } from "../../Engine/Math/WorldBasis";
import type {
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
	FPhysicsWorldSettingsDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import { ReadView, type IPhysicsBridgeExports } from "./PhysicsBridgeContract";
import { CSPhysicsBodies, type FBodyEntry } from "./PhysicsBodies";
import { CSPhysicsCharacters } from "./PhysicsCharacters";
import { CSPhysicsCommandDispatcher } from "./PhysicsCommandDispatcher";
import { CSPhysicsQueries } from "./PhysicsQueries";
import { CSPhysicsRenderPoseStore } from "./PhysicsRenderPoseStore";
import { CSPhysicsSdfSurface } from "./PhysicsSdfSurface";
import { CSPhysicsStepRows } from "./PhysicsStepRows";
import { CSPhysicsStepSnapshots } from "./PhysicsStepSnapshots";

export interface FPhysicsStepOutput {
	step: number;
	renderVersion: number;
	bodyCount: number;
	bodies: ArrayBuffer;
	characterCount: number;
	characters: ArrayBuffer;
	overlaps: Int32Array<ArrayBuffer> | null;
	/** Present only when the installed SDF sample changed; null invalidates. */
	sdfState?: FSdfAppliedState | null;
}

/**
 * Everything that talks to a loaded PhysicsBridge: shapes, bodies, commands,
 * the engine side of the character controller (platform carry + MoveCharacter),
 * kinematic pose -> velocity, queries and stepping. No ports, no timing
 * (PhysicsWorker).
 */
export class CSPhysicsWorldBridge {
	private readonly _bridge: IPhysicsBridgeExports;

	private readonly _bodies: CSPhysicsBodies;

	private readonly _characters: CSPhysicsCharacters<FBodyEntry>;

	/**
	 * The world was recreated (a scene load): called so the SDF worker sends
	 * its chunks again.
	 */
	public OnSdfReset: ( () => void ) | null = null;

	private readonly _sdf: CSPhysicsSdfSurface;

	private readonly _queries: CSPhysicsQueries;

	private readonly _commands: CSPhysicsCommandDispatcher;

	private readonly _snapshots = new CSPhysicsStepSnapshots();

	private readonly _rows = new CSPhysicsStepRows( this._snapshots );

	private _stepIndex = 0;

	private _renderVersion = 0;

	public readonly RenderPoses: CSPhysicsRenderPoseStore | null;

	public constructor( bridge: IPhysicsBridgeExports, renderPoses = false ) {
		this._bridge = bridge;
		this._sdf = new CSPhysicsSdfSurface( bridge );
		this.RenderPoses = renderPoses ? new CSPhysicsRenderPoseStore() : null;
		this._bodies = new CSPhysicsBodies( bridge, this.RenderPoses );
		this._queries = new CSPhysicsQueries(
			bridge, ( entityId ) => this._bodies.GetMovable( entityId )?.handle,
		);
		this._characters = new CSPhysicsCharacters(
			bridge, this._bodies.Entities, this._bodies.ByHandle,
			( body, x, y, z, qx, qy, qz, qw ) => this._bodies.SetPoseAwake(
				body, x, y, z, qx, qy, qz, qw,
			),
		);
		this._commands = new CSPhysicsCommandDispatcher(
			this._bodies, this._characters, this._queries,
			{
				IsZUp: () => this._zUp,
				UsesLegacyCoordinates: () => this._legacyGameCoordinates,
				CreateWorld: ( settings ) => this.CreateWorld( settings ),
				SetSdfChunk: ( command, rotation ) => this._sdf.SetSdfChunk( command, rotation ),
				RemoveSdfChunk: ( key ) => this._sdf.RemoveSdfChunk( key ),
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

	public CreateWorld( settings: FPhysicsWorldSettingsDescriptor ): void {
		let zUp = settings.zUp === true;

		if ( zUp && !this._bridge.CreateWorldZUp && settings.legacyGameCoordinates ) {
			CSLogger.LogWarning( "[PhysicsWorld] Bridge has no Z-up export. Using Y-up for this session." );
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
		this._sdf.Reset();
		this.OnSdfReset?.();
	}

	public HandleSdf( message: FSdfToPhysics ): void {
		this._sdf.HandleSdf( message, this._zUp );
	}

	public ApplySdf( deadline: number ): void {
		this._sdf.ApplySdf( deadline, this._zUp );
	}

	public get SdfQueued(): number {
		return this._sdf.SdfQueued;
	}

	public TakeSdfTaken(): number[] {
		return this._sdf.TakeSdfTaken();
	}

	//#endregion

	//#region Commands

	public ApplyCommands(
		commands: FPhysicsCommand[],
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		this._commands.ApplyCommands( commands, reply );
	}

	public ApplyBatch(
		data: Float64Array,
		length: number,
		objects: readonly FPhysicsCommand[] | null,
		reply: ( message: FPhysicsToGameLogicMessage ) => void,
	): void {
		this._commands.ApplyBatch( data, length, objects, reply );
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
	public Step( dt: number ): FPhysicsStepOutput {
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

		const result: FPhysicsStepOutput = {
			step,
			renderVersion: this._renderVersion,
			bodyCount,
			bodies: bodies.buffer,
			characterCount,
			characters: characters.buffer,
			overlaps: this.PackOverlapsInternal(),
		};

		const sdfState = this._sdf.TakeState();

		if ( sdfState !== undefined ) {
			result.sdfState = sdfState;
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

	private PackOverlapsInternal(): Int32Array<ArrayBuffer> | null {
		const events = ReadView( this._bridge.GetLastOverlapEvents() );

		// slice() gave a copy of its own: it can be transferred as it is.
		return events.length > 0 ? events : null;
	}

	//#endregion
}

/** @deprecated Use FPhysicsStepOutput. */
export type { FPhysicsStepOutput as PhysicsStepOutput };

/** @deprecated Use CSPhysicsWorldBridge. */
export { CSPhysicsWorldBridge as PhysicsWorld };
