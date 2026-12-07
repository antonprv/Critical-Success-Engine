// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Cross, type CSDataStream, type FStreamBatch } from "@cse/datastream";
import {
	CSScriptBridge, type IScriptFastTransport, type IScriptSlotTransport,
} from "./Bridge.ts";
import type {
	IScriptFastServer,
	IScriptSlotServer,
} from "./ScriptsWasmLoader.ts";
import {
	CSScriptCommandWriter,
	EScriptHook, EScriptLifecycle, ReadResults, TransformStride,
	type FScriptInputSnapshot, type EScriptLogLevel, type EScriptOverlapEvent,
	type FScriptLogMetadata,
} from "./ScriptProtocol.ts";
import type { FSlotAreas, CSSlotWriter } from "@cse/datastream";

/**
 * One metadata/IL/PDB update emitted for the currently loaded managed assembly.
 */
export interface FManagedScriptHotReload {
	ModuleVersionId: string;
	Metadata: string;
	Il: string;
	Pdb: string;
}

/** The .NET side: the game's C# components behind one call per phase. */
export interface IScriptBackend {
	/** Assembly transform basis. Absent or 1 uses legacy Y up. */
	readonly CoordinateVersion?: 1 | 2;
	/** Optional managed log metadata tail; absent means legacy results. */
	readonly LogMetadataVersion?: 1 | 2;
	/** The C# component classes it found (simple and full names). */
	readonly Names: string[];
	ReadInspectorEnum?( componentId: number, fieldName: string ): string | null;
	ReadInspectorCollection?( componentId: number, fieldName: string ): string
		| null;
	/** Whether this runtime can apply method-body Hot Reload deltas. */
	readonly HotReloadSupported?: boolean;
	/** MVID of the loaded assembly; unchanged across metadata generations. */
	readonly ModuleVersionId?: string;
	/** Apply one validated Roslyn metadata/IL/PDB delta. */
	ApplyHotReload?( update: FManagedScriptHotReload ): void;
	/**
	 * One phase: the batch's commands (see ScriptProtocol.ts) in; the areas
	 * the results are in (read before the next phase).
	 */
	Run( commands: CSSlotWriter ): FSlotAreas;
	/** Calls of contracts through the shared slots (see Bridge.ts). */
	readonly Slots?: IScriptSlotTransport | null;
	/** Where C#'s calls of contracts implemented in TypeScript go. */
	ServeSlots?( server: IScriptSlotServer ): void;
	/** Fast calls of methods of numbers alone (see Bridge.ts). */
	readonly Fast?: IScriptFastTransport | null;
	/** Where C#'s fast calls go. */
	ServeFast?( server: IScriptFastServer ): void;
	/** Hook runs without commands (ScriptHost.RunHookFast). */
	readonly Hooks?: IScriptFastHooks | null;
}

/**
 * Hook runs without commands: the time as numbers, the entities' poses in
 * an area of the WebAssembly memory C# keeps pinned (TransformStride doubles
 * each), the ones that changed written back at its start.
 */
export interface IScriptFastHooks {
	/** The pose area, viewed anew (the memory may grow, the area move). */
	Poses(): Float64Array;
	/** Room for at least `count` poses. */
	Grow( count: number ): void;
	/**
	 * Runs the hook with `count` poses in; how many changed (at the area's
	 * start), plus MoreResults when TakeResults has more.
	 */
	Run(
		hook: EScriptHook, dt: number, elapsed: number, frameCount: number,
		physicsStepCount: number, count: number,
	): number;
	/** The rest of a run's results (logs, toasts, errors...), as Run's. */
	TakeResults(): FSlotAreas;
}

/** In FastHooks.Run's answer: there are results beyond the poses. */
export const MoreResults = 1 << 30;

/** Whether two inputs are the same (nothing to send again). */
function SameInput(
	a: FScriptInputSnapshot,
	b: FScriptInputSnapshot | null,
): boolean {
	if ( !b || a.Move[0] !== b.Move[0] || a.Move[1] !== b.Move[1]
		|| !SameStrings( a.Down, b.Down )
		|| !SameStrings( a.JustPressed, b.JustPressed ) ) {
		return false;
	}
	// (key by key: no arrays of keys made - this runs every input phase)
	let count = 0;

	for ( const key in a.Values ) {
		if ( a.Values[key] !== b.Values[key] ) {
			return false;
		}
		count++;
	}
	for ( const key in b.Values ) {
		count -= key in a.Values ? 1 : 2;
	}
	return count === 0;
}

function SameStrings( a: string[], b: string[] ): boolean {
	if ( a.length !== b.length ) {
		return false;
	}
	for ( let i = 0; i < a.length; i++ ) {
		if ( a[i] !== b[i] ) {
			return false;
		}
	}
	return true;
}

/** The input as it was sent (the snapshot's arrays may be reused). */
function CopyInput( input: FScriptInputSnapshot ): FScriptInputSnapshot {
	return {
		Down: [ ...input.Down ],
		JustPressed: [ ...input.JustPressed ],
		Values: { ...input.Values },
		Move: [ input.Move[0], input.Move[1] ],
	};
}

/**
 * What the runtime needs from the engine around it (the game logic worker's
 * world, or a test's).
 */
export interface IScriptHostWorld {
	/**
	 * Writes the entity's position and rotation (x, y, z, x, y, z, w) at
	 * `offset`; false when it is gone.
	 */
	ReadTransform( entity: number, out: Float64Array, offset: number ): boolean;
	WriteTransform( entity: number, pose: Float64Array, offset: number ): void;
	DestroyEntity( entity: number ): void;
	Toast( text: string ): void;
	SetHud( key: string, text: string ): void;
	Log(
		level: EScriptLogLevel,
		text: string,
		metadata?: FScriptLogMetadata
	): void;
	/**
	 * A C# component threw (or could not be made); `component` names it ("Class
	 * on \"Entity\"").
	 */
	ComponentFailed(
		component: string,
		message: string,
		metadata?: FScriptLogMetadata
	): void;
}

export interface FScriptPhaseInfo {
	Elapsed: number;
	FrameCount: number;
	PhysicsStepCount: number;
	/**
	 * The player's input (the input phase sends it); a function is asked only
	 * when there are C# components to send it to.
	 */
	Input?: FScriptInputSnapshot | ( () => FScriptInputSnapshot ) | undefined;
}

/**
 * Runs C# components for the engine. A component's lifecycle and events are
 * queued as they happen; {@link RunHook}, once per phase after the TypeScript
 * components, sends them with the entities' transforms and the CSDataStream's
 * messages for C# in one call, and applies what comes back: moved transforms,
 * C#'s messages (delivered to TypeScript subscribers), HUD, toasts, logs,
 * destroyed entities. Without C# components and messages it costs nothing.
 */
export class CSScriptRuntime {
	private readonly _commands = new CSScriptCommandWriter();

	private readonly _backend: IScriptBackend;

	private readonly _world: IScriptHostWorld;

	private readonly _stream: CSDataStream;

	// set by the stream as it connects
	private _receive!: ( batch: FStreamBatch ) => void;

	// entity -> how many C# components it has
	private readonly _entities = new Map<number, number>();

	private _nextId = 1;

	// component -> "Class on "Entity"", for error reports
	private readonly _names = new Map<number, string>();

	private _live = 0;

	private _poses = new Float64Array( TransformStride * 16 );

	// inside a phase's call: C# calling TypeScript calling C# must not send
	// the queue again
	private _running = false;

	/**
	 * Calls between TypeScript and C# through contracts (.contract files).
	 * Before a call into C#, the queued commands go first (a component made
	 * this frame exists there), unless C# is the one running.
	 */
	public readonly Bridge: CSScriptBridge;

	public constructor(
		backend: IScriptBackend,
		stream: CSDataStream,
		world: IScriptHostWorld,
	) {
		this._backend = backend;
		this._world = world;
		this._stream = stream;
		this.Bridge = new CSScriptBridge(
			backend.Slots ?? null,
			backend.Fast ?? null,
		);
		this.Bridge.BeforeCall = () => {
			if ( !this._running && this._commands.Count > 0 ) {
				this.SendInternal();
			}
		};
		backend.ServeSlots?.( this.Bridge );
		backend.ServeFast?.( this.Bridge );
		stream.Connect( {
			Send: ( batch ) => this._commands.Stream( batch ),
			OnReceive: ( receive ) => {
				this._receive = receive;
			},
		} );
	}

	/** The C# component classes scenes can name. */
	public get Names(): string[] {
		return this._backend.Names;
	}

	public ReadInspectorEnum( componentId: number, fieldName: string ): string
		| null {
		if ( this._running || !this._names.has( componentId ) ) {
			return null;
		}
		return this._backend.ReadInspectorEnum?.( componentId, fieldName )
			?? null;
	}

	public ReadInspectorCollection(
		componentId: number,
		fieldName: string,
	): string | null {
		if ( this._running || !this._names.has( componentId ) ) {
			return null;
		}
		return this._backend.ReadInspectorCollection?.( componentId, fieldName )
			?? null;
	}

	/** Whether the loaded .NET runtime supports managed Hot Reload. */
	public get HotReloadSupported(): boolean {
		return this._backend.HotReloadSupported ?? false;
	}

	/** MVID of the loaded managed assembly. */
	public get ModuleVersionId(): string | null {
		return this._backend.ModuleVersionId ?? null;
	}

	/** Applies a managed delta at the worker's message boundary. */
	public ApplyHotReload( update: FManagedScriptHotReload ): void {
		if ( !this._backend.ApplyHotReload || !this.HotReloadSupported ) {
			throw new Error(
				"The loaded .NET runtime does not support managed Hot Reload",
			);
		}
		if ( this._backend.ModuleVersionId !== update.ModuleVersionId ) {
			throw new Error(
				"The managed Hot Reload delta targets a stale assembly "
					+ "revision",
			);
		}
		this._backend.ApplyHotReload( update );
	}

	/** Live C# components. */
	public get Count(): number {
		return this._live;
	}

	/**
	 * Makes a C# component on an entity; returns its id. It gets the entity's
	 * transform with it.
	 */
	public Create(
		entity: number,
		entityName: string,
		className: string,
		fields: Record<string, unknown> | null,
	): number {
		const id = this._nextId++;
		this._commands.Create( id, entity, entityName, className, fields );
		this._entities.set( entity, ( this._entities.get( entity ) ?? 0 ) + 1 );
		this._names.set( id, `${ className } on "${ entityName }"` );
		this._live++;
		const pose = new Float64Array( TransformStride );
		pose[0] = entity;
		if ( this._world.ReadTransform( entity, pose, 1 ) ) {
			this._commands.Transforms( pose );
		}
		return id;
	}

	public Awake( component: number ): void {
		this._commands.Lifecycle( component, EScriptLifecycle.Awake );
	}

	public Start( component: number ): void {
		this._commands.Lifecycle( component, EScriptLifecycle.Start );
	}

	public Event(
		component: number,
		kind: EScriptOverlapEvent,
		other: number,
		otherName: string,
	): void {
		this._commands.Event( component, kind, other, otherName );
	}

	public SetEnabled( component: number, enabled: boolean ): void {
		this._commands.Enabled( component, enabled );
	}

	public Destroy( component: number, entity: number ): void {
		this._commands.Destroy( component );
		this._names.delete( component );
		const left = this._entities.get( entity )! - 1;

		if ( left > 0 ) {
			this._entities.set( entity, left );
		}
		else {
			this._entities.delete( entity );
		}
		this._live--;
	}

	/** Runs a hook on the C# components (and everything queued before it). */
	public RunHook(
		hook: EScriptHook,
		dt: number,
		phase: FScriptPhaseInfo,
	): void {
		this._stream.Flush();
		if ( this._live === 0 && this._commands.Count === 0 ) {
			return;
		}
		// the input goes only when it changed (C# keeps the last)
		const input = phase.Input && hook === EScriptHook.InputUpdate
			? typeof phase.Input === "function" ? phase.Input() : phase.Input
			: null;
		const newInput = input !== null && !SameInput( input, this._input );
		const hooks = this._backend.Hooks;

		// nothing but the hook: numbers and poses in shared memory, no
		// commands at all
		if ( hooks && this._commands.Count === 0 && !newInput ) {
			this.RunFastInternal( hooks, hook, dt, phase );
			return;
		}
		this._commands.Time(
			phase.Elapsed,
			phase.FrameCount,
			phase.PhysicsStepCount,
		);
		if ( newInput ) {
			this._commands.Input( input );
			this._input = CopyInput( input );
		}
		this.QueueTransformsInternal();
		this._commands.Hook( hook, dt );
		this.SendInternal();
	}

	/** The input C# has (the last sent). */
	private _input: FScriptInputSnapshot | null = null;

	/** A hook run the fast way (FastHooks). */
	private RunFastInternal(
		hooks: IScriptFastHooks,
		hook: EScriptHook,
		dt: number,
		phase: FScriptPhaseInfo,
	): void {
		let poses = hooks.Poses();

		if ( poses.length < this._entities.size * TransformStride ) {
			hooks.Grow( this._entities.size );
			poses = hooks.Poses();
		}
		let count = 0;

		for ( const entity of this._entities.keys() ) {
			const at = count * TransformStride;

			poses[at] = entity;
			if ( this._world.ReadTransform( entity, poses, at + 1 ) ) {
				count++;
			}
		}
		this._running = true;
		let answer: number;

		try {
			answer = hooks.Run(
				hook, dt, phase.Elapsed, phase.FrameCount,
				phase.PhysicsStepCount, count,
			);
		} finally {
			this._running = false;
		}
		Cross( 0 );
		const changed = answer & ~MoreResults;
		// (the area may have grown in the run)
		const out = hooks.Poses();

		for ( let i = 0; i < changed; i++ ) {
			const at = i * TransformStride;

			this._world.WriteTransform( out[at]!, out, at + 1 );
		}
		if ( answer & MoreResults ) {
			Cross( 0 );
			this.ApplyInternal( hooks.TakeResults() );
		}
	}

	/** Sends the queue and applies what comes back. */
	private SendInternal(): void {
		this._running = true;
		try {
			const results = this._backend.Run( this._commands.Take() );

			Cross( 0 );
			this.ApplyInternal( results );
		} finally {
			this._running = false;
		}
	}

	private QueueTransformsInternal(): void {
		const needed = this._entities.size * TransformStride;

		if ( this._poses.length < needed ) {
			this._poses = new Float64Array( needed * 2 );
		}
		let offset = 0;

		for ( const entity of this._entities.keys() ) {
			this._poses[offset] = entity;
			if ( this._world.ReadTransform(
				entity,
				this._poses,
				offset + 1,
			) ) {
				offset += TransformStride;
			}
		}
		if ( offset > 0 ) {
			this._commands.Transforms( this._poses.subarray( 0, offset ) );
		}
	}

	private ApplyInternal( areas: FSlotAreas ): void {
		const results = ReadResults( areas, this._backend.LogMetadataVersion );
		const transforms = results.Transforms;

		for ( let offset = 0; offset
			< transforms.length; offset += TransformStride ) {
			this._world.WriteTransform(
				transforms[offset]!,
				transforms,
				offset + 1,
			);
		}
		for ( const batch of results.Stream ) {
			this._receive( batch );
		}
		for ( const text of results.Toasts ) {
			this._world.Toast( text );
		}
		for ( const [key, text] of results.Hud ) {
			this._world.SetHud( key, text );
		}
		for ( const [index, [level, text]] of results.Logs.entries() ) {
			const metadata = results.LogMetadata?.[index];

			if ( metadata === undefined ) {
				this._world.Log( level, text );
			}
			else {
				this._world.Log( level, text, metadata );
			}
		}
		for ( const [
			index,
			[component, message],
		] of results.Errors.entries() ) {
			const name = this._names.get( component ) ?? `#${ component }`;
			const metadata = results.ErrorMetadata?.[index];

			if ( metadata === undefined ) {
				this._world.ComponentFailed(
					name,
					message,
				);
			}
			else {
				this._world.ComponentFailed( name, message, metadata );
			}
		}
		for ( const entity of results.Destroy ) {
			this._world.DestroyEntity( entity );
		}
	}
}

/** @deprecated Use IScriptBackend. */
export type { IScriptBackend as ScriptBackend };

/** @deprecated Use IScriptFastHooks. */
export type { IScriptFastHooks as FastHooks };

/** @deprecated Use IScriptHostWorld. */
export type { IScriptHostWorld as ScriptHostWorld };

/** @deprecated Use FScriptPhaseInfo. */
export type { FScriptPhaseInfo as PhaseInfo };

/** @deprecated Use CSScriptRuntime. */
export { CSScriptRuntime as ScriptRuntime };
