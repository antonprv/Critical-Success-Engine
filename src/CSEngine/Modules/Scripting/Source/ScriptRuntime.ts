// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Cross, type DataStream } from "@cse/datastream";
import { ScriptBridge, type FastTransport } from "./Bridge.ts";
import type { FastServer } from "./ScriptsWasmLoader.ts";
import {
	CommandWriter, Hook, Lifecycle, ReadResults, TransformStride,
	type InputSnapshot, type LogLevel, type OverlapEvent,
} from "./ScriptProtocol.ts";

/** The .NET side: the game's C# components behind one call per phase. */
export interface ScriptBackend {
	/** The C# component classes it found (simple and full names). */
	readonly Names: string[];
	Run( commands: Uint8Array ): Uint8Array;
	/** TypeScript calling a contract implemented in C# (see Bridge.ts). */
	Call?( request: Uint8Array ): Uint8Array;
	/** Where C#'s calls of contracts implemented in TypeScript go. */
	Serve?( handler: ( request: Uint8Array ) => Uint8Array ): void;
	/** Fast calls of methods of numbers alone (see Bridge.ts). */
	readonly Fast?: FastTransport | null;
	/** Where C#'s fast calls go. */
	ServeFast?( server: FastServer ): void;
	/** Hook runs without MessagePack (ScriptHost.RunHookFast). */
	readonly Hooks?: FastHooks | null;
}

/**
 * Hook runs without MessagePack: the time as numbers, the entities' poses in
 * an area of the WebAssembly memory C# keeps pinned (TransformStride doubles
 * each), the ones that changed written back at its start.
 */
export interface FastHooks {
	/** The pose area, viewed anew (the memory may grow, the area move). */
	Poses(): Float64Array;
	/** Room for at least `count` poses. */
	Grow( count: number ): void;
	/**
	 * Runs the hook with `count` poses in; how many changed (at the area's
	 * start), plus MoreResults when TakeResults has more.
	 */
	Run(
		hook: Hook, dt: number, elapsed: number, frameCount: number,
		physicsStepCount: number, count: number,
	): number;
	/** The rest of a run's results (logs, toasts, errors...): MessagePack. */
	TakeResults(): Uint8Array;
}

/** In FastHooks.Run's answer: there are results beyond the poses. */
export const MoreResults = 1 << 30;

/** Whether two inputs are the same (nothing to send again). */
function SameInput( a: InputSnapshot, b: InputSnapshot | null ): boolean {
	if ( !b || a.Move[0] !== b.Move[0] || a.Move[1] !== b.Move[1]
		|| !SameStrings( a.Down, b.Down )
		|| !SameStrings( a.JustPressed, b.JustPressed ) ) {
		return false;
	}
	const keys = Object.keys( a.Values );

	return keys.length === Object.keys( b.Values ).length
		&& keys.every( ( key ) => a.Values[key] === b.Values[key] );
}

function SameStrings( a: string[], b: string[] ): boolean {
	return a.length === b.length && a.every( ( value, i ) => value === b[i] );
}

/** The input as it was sent (the snapshot's arrays may be reused). */
function CopyInput( input: InputSnapshot ): InputSnapshot {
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
export interface ScriptHostWorld {
	/**
	 * Writes the entity's position and rotation (x, y, z, x, y, z, w) at
	 * `offset`; false when it is gone.
	 */
	ReadTransform( entity: number, out: Float64Array, offset: number ): boolean;
	WriteTransform( entity: number, pose: Float64Array, offset: number ): void;
	DestroyEntity( entity: number ): void;
	Toast( text: string ): void;
	SetHud( key: string, text: string ): void;
	Log( level: LogLevel, text: string ): void;
	/**
	 * A C# component threw (or could not be made); `component` names it ("Class
	 * on \"Entity\"").
	 */
	ComponentFailed( component: string, message: string ): void;
}

export interface PhaseInfo {
	Elapsed: number;
	FrameCount: number;
	PhysicsStepCount: number;
	/**
	 * The player's input (the input phase sends it); a function is asked only
	 * when there are C# components to send it to.
	 */
	Input?: InputSnapshot | ( () => InputSnapshot ) | undefined;
}

/**
 * Runs C# components for the engine. A component's lifecycle and events are
 * queued as they happen; {@link RunHook}, once per phase after the TypeScript
 * components, sends them with the entities' transforms and the DataStream's
 * messages for C# in one call, and applies what comes back: moved transforms,
 * C#'s messages (delivered to TypeScript subscribers), HUD, toasts, logs,
 * destroyed entities. Without C# components and messages it costs nothing.
 */
export class ScriptRuntime {
	private readonly _commands = new CommandWriter();

	private readonly _backend: ScriptBackend;

	private readonly _world: ScriptHostWorld;

	private readonly _stream: DataStream;

	// set by the stream as it connects
	private _receive!: ( bytes: Uint8Array ) => void;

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
	public readonly Bridge: ScriptBridge;

	public constructor(
		backend: ScriptBackend,
		stream: DataStream,
		world: ScriptHostWorld,
	) {
		this._backend = backend;
		this._world = world;
		this._stream = stream;
		this.Bridge = new ScriptBridge( ( request ) => {
			if ( !backend.Call ) {
				throw new Error(
					"This C# runtime can't take calls (no bridge)",
				);
			}
			if ( !this._running && this._commands.Count > 0 ) {
				this.Send();
			}
			return backend.Call( request );
		}, backend.Fast ?? null );
		this.Bridge.BeforeCall = () => {
			if ( !this._running && this._commands.Count > 0 ) {
				this.Send();
			}
		};
		backend.Serve?.( ( request ) => this.Bridge.Serve( request ) );
		backend.ServeFast?.( this.Bridge );
		stream.Connect( {
			Send: ( bytes ) => this._commands.Stream( bytes ),
			OnReceive: ( receive ) => {
				this._receive = receive;
			},
		} );
	}

	/** The C# component classes scenes can name. */
	public get Names(): string[] {
		return this._backend.Names;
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
		this._commands.Lifecycle( component, Lifecycle.Awake );
	}

	public Start( component: number ): void {
		this._commands.Lifecycle( component, Lifecycle.Start );
	}

	public Event(
		component: number,
		kind: OverlapEvent,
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
	public RunHook( hook: Hook, dt: number, phase: PhaseInfo ): void {
		this._stream.Flush();
		if ( this._live === 0 && this._commands.Count === 0 ) {
			return;
		}
		// the input goes only when it changed (C# keeps the last)
		const input = phase.Input && hook === Hook.InputUpdate
			? typeof phase.Input === "function" ? phase.Input() : phase.Input
			: null;
		const newInput = input !== null && !SameInput( input, this._input );
		const hooks = this._backend.Hooks;

		// nothing but the hook: numbers and poses in shared memory, no
		// MessagePack at all
		if ( hooks && this._commands.Count === 0 && !newInput ) {
			this.RunFast( hooks, hook, dt, phase );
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
		this.QueueTransforms();
		this._commands.Hook( hook, dt );
		this.Send();
	}

	/** The input C# has (the last sent). */
	private _input: InputSnapshot | null = null;

	/** A hook run the fast way (FastHooks). */
	private RunFast(
		hooks: FastHooks,
		hook: Hook,
		dt: number,
		phase: PhaseInfo,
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
			const results = hooks.TakeResults();

			Cross( results.length );
			this.Apply( results );
		}
	}

	/** Sends the queue and applies what comes back. */
	private Send(): void {
		this._running = true;
		try {
			const commands = this._commands.Take();
			const results = this._backend.Run( commands );

			Cross( commands.length + results.length );
			this.Apply( results );
		} finally {
			this._running = false;
		}
	}

	private QueueTransforms(): void {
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

	private Apply( bytes: Uint8Array ): void {
		const results = ReadResults( bytes );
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
		for ( const [key, text] of Object.entries( results.Hud ) ) {
			this._world.SetHud( key, text );
		}
		for ( const [level, text] of results.Logs ) {
			this._world.Log( level, text );
		}
		for ( const [component, message] of results.Errors ) {
			this._world.ComponentFailed(
				this._names.get( component ) ?? `#${ component }`,
				message,
			);
		}
		for ( const entity of results.Destroy ) {
			this._world.DestroyEntity( entity );
		}
	}
}
