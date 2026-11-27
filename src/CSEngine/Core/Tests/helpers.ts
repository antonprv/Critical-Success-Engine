// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { vi, type MockInstance } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import { DataStream } from "@cse/datastream";
import type { IEngineContext } from "../Source/Engine/Core/EngineContext";
import type { Entity } from "../Source/Engine/Core/Entity";
import { CSEntityWorld } from "../Source/Engine/Core/EntityWorld";

/**
 * An EntityWorld wired to a bare engine object - enough for entities and
 * components that only need the world.
 */
export function MakeWorld( extra: Partial<IEngineContext> = {} ): {
	engine: IEngineContext;
	world: CSEntityWorld;
} {
	// every world has a DataStream and no C# scripts, unless the test says
	const engine = {
		Stream: new DataStream(), Scripts: null, Container: null, ...extra,
	} as {
		World?: CSEntityWorld;
	} & Partial<IEngineContext>;
	const world = new CSEntityWorld( engine as IEngineContext );
	engine.World = world;
	return { engine: engine as IEngineContext, world };
}

/**
 * Records every hook call as "<tag>:<Hook>" - or "<tag>:<Hook>(<other entity
 * name>)" for the overlap hooks.
 */
export function MakeProbe( log: string[] ): new () => Component
	& { Tag: string; } {
	return class Probe extends Component {
		public Tag = "";

		private NoteInternal( hook: string, other?: Entity ): void {
			log.push(
				`${ this.Tag }:${ hook }${ other ? `(${ other.Name })` : "" }`,
			);
		}

		public override Awake(): void {
			this.NoteInternal( "Awake" );
		}

		public override Start(): void {
			this.NoteInternal( "Start" );
		}

		public override Update(): void {
			this.NoteInternal( "Update" );
		}

		public override OnPhysicsUpdate(): void {
			this.NoteInternal( "OnPhysicsUpdate" );
		}

		public override OnInputUpdate(): void {
			this.NoteInternal( "OnInputUpdate" );
		}

		public override OnUIUpdate(): void {
			this.NoteInternal( "OnUIUpdate" );
		}

		public override OnPhysicsSync(): void {
			this.NoteInternal( "OnPhysicsSync" );
		}

		public override OnCollisionEnter( other: Entity ): void {
			this.NoteInternal( "OnCollisionEnter", other );
		}

		public override OnCollisionExit( other: Entity ): void {
			this.NoteInternal( "OnCollisionExit", other );
		}

		public override OnTriggerEnter( other: Entity ): void {
			this.NoteInternal( "OnTriggerEnter", other );
		}

		public override OnTriggerExit( other: Entity ): void {
			this.NoteInternal( "OnTriggerExit", other );
		}

		public override OnDestroy(): void {
			this.NoteInternal( "OnDestroy" );
		}
	};
}

/** Silences (and records) what the Logger writes to the console. */
type ConsoleSpy = MockInstance<( ...args: unknown[] ) => void>;

export function SilenceConsole(): {
	error: ConsoleSpy;
	warn: ConsoleSpy;
	log: ConsoleSpy;
	debug: ConsoleSpy;
} {
	return {
		error: vi.spyOn( console, "error" )
			.mockImplementation( () => undefined ),
		warn: vi.spyOn( console, "warn" ).mockImplementation( () => undefined ),
		log: vi.spyOn( console, "log" ).mockImplementation( () => undefined ),
		debug: vi.spyOn( console, "debug" )
			.mockImplementation( () => undefined ),
	};
}

/**
 * A stand-in for the physics bridge's MemoryView results (Step, the overlap
 * events): `slice` copies the numbers out, `dispose` is recorded.
 */
export function BridgeView<
	T extends Float64Array<ArrayBuffer> | Int32Array<ArrayBuffer>,
>(
	values: T,
): { length: number; slice: () => T; dispose: () => void; } {
	return {
		length: values.length,
		slice: () => values.slice() as T,
		dispose: () => undefined,
	};
}
