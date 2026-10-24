// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Encode } from "@cse/datastream";
import { Inject, Installer, type ContainerBuilder } from "@cse/di";
import {
	ContractId, FromCSharp, Implements, LinkSlots, NoEntity, ScriptBridge,
	SlotReader, SlotWriter, type ScriptBackend, type SlotTransport,
} from "@cse/scripting";
import { Harness } from "./Harness";
import {
	Comp,
	Ent,
	type SceneManifest,
} from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { Component } from "../Source/Engine/Core/Component";
import { Logger } from "../Source/Logging/Logger";
import type { EngineContext } from "../Source/Engine/Core/EngineContext";
import {
	IArena, IEmpty, type Hit,
} from "../../Modules/Scripting/Tests/Contracts/Arena.contract.ts";
import type {
	Place,
	Team,
} from "../../Modules/Scripting/Tests/Contracts/Shared/Geometry.contract.ts";

/**
 * The .NET side played by the test: a bridge of its own, the slots linked
 * both ways (as the runtimes share them); it answers calls and records them.
 */
class FakeHost implements ScriptBackend {
	public readonly Names = [];

	public readonly Calls: unknown[] = [];

	public Answer = 7;

	/** The engine's bridge (it serves "C#"'s calls). */
	public Engine: ScriptBridge | null = null;

	private readonly _toCSharp = LinkSlots( () => this.CSharp );

	private readonly _fromCSharp = LinkSlots( () => this.Engine! );

	/** "C#": calls the engine's TypeScript, answers its calls. */
	public readonly CSharp = new ScriptBridge(
		Both( this._fromCSharp.Caller, this._toCSharp.Served ),
	);

	public readonly Slots = Both(
		this._toCSharp.Caller,
		this._fromCSharp.Served,
	);

	public constructor() {
		this.CSharp.Resolver = ( contract, entity ) => ( {
			Total: () => {
				this.Calls.push( [ contract.Name, entity, "Total" ] );
				return this.Answer;
			},
		} );
	}

	public Run(): Uint8Array {
		return Encode(
			{
				Transforms: new Uint8Array(),
				Stream: [],
				Toasts: [],
				Hud: {},
				Logs: [],
				Destroy: [],
				Errors: [],
			},
		);
	}

	public ServeSlots( server: ScriptBridge ): void {
		this.Engine = server;
	}

	/** C# calling a method of IArena on the TypeScript side. */
	public Ask( entity: number ): IArena {
		return this.CSharp.CSharp( IArena, entity );
	}

	/** A call of a method a contract hasn't, written straight into a slot. */
	public Raw( contract: string, entity: number, method: number ): string {
		const areas = this._fromCSharp.Caller.Areas( 0, 0 );
		const w = new SlotWriter( areas );

		w.Number( ContractId( contract ) );
		w.Number( entity );
		w.Number( method );
		const ok = this._fromCSharp.Caller.Call( 0 );

		return `${ ok } ${ new SlotReader( areas ).String() }`;
	}
}

/** A transport calling through one link and serving through another. */
function Both( out: SlotTransport, into: SlotTransport ): SlotTransport {
	return {
		Depths: out.Depths,
		Areas: ( way, depth ) => ( way === 0 ? out : into ).Areas( way, depth ),
		Call: ( depth ) => out.Call( depth ),
	};
}

/** A TypeScript component that uses the C# implementation on its entity. */
class Scoreboard extends Component {
	@FromCSharp( IArena ) public Arena!: IArena;
}

/** A TypeScript component C# reaches on its entity ([FromTypeScript] there). */
@Implements( IArena )
class Pit extends Component implements IArena {
	public Points = 0;

	public Add( points: number ): void {
		this.Points += points;
	}

	public Total(): number {
		return this.Points;
	}

	public Echo( hit: Hit ): Hit {
		return hit;
	}

	public Find( _name: string | null, _team: Team ): Place | null {
		return null;
	}

	public Count(): number[] {
		return [];
	}

	public Fail( message: string ): void {
		throw new Error( message );
	}

	public Toggle( on: boolean ): boolean {
		return on;
	}
}

/** The game's service, implemented in C#, bound for TypeScript's @Inject. */
class ArenaInstaller extends Installer<EngineContext> {
	public InstallBindings( builder: ContainerBuilder ): void {
		builder.Bind( IArena ).FromCSharp();
		builder.BindInstance( IEmpty, {} );
	}
}

class Referee extends Component {
	@Inject( IArena ) public Arena!: IArena;
}

const Scene: SceneManifest = {
	id: "bridge",
	name: "Bridge",
	description: "",
	entities: [
		Ent( "Board", [Comp( Scoreboard ), Comp( Referee )] ),
		Ent( "Pit", [Comp( Pit )] ),
	],
};

async function Boot( host: FakeHost | null ): Promise<Harness> {
	const harness = new Harness(
		new SceneRegistry().Register( Scene ),
		undefined,
		undefined,
		undefined,
		undefined,
		host ? async () => host : null,
		[new ArenaInstaller()],
	);
	await harness.BootToScene();
	return harness;
}

afterEach( () => {
	vi.restoreAllMocks();
} );

describe( "DI across languages", () => {
	it(
		"@FromCSharp reaches the C# implementation on the component's entity; "
			+ "@Inject of a FromCSharp binding, the C# container's",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( host );
			const board = harness.runtime.Context.World.FindByName( "Board" )!;

			expect( board.GetComponent( Scoreboard )!.Arena.Total() ).toBe( 7 );
			expect( board.GetComponent( Referee )!.Arena.Total() ).toBe( 7 );
			expect( host.Calls ).toEqual( [
				["Sample.IArena", board.Id, "Total"],
				["Sample.IArena", NoEntity, "Total"],
			] );
		},
	);

	it(
		"C# reaches a TypeScript component marked @Implements on the entity, "
			+ "else the container's binding",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( host );
			const pit = harness.runtime.Context.World.FindByName( "Pit" )!;

			host.Ask( pit.Id ).Add( 5 );
			expect( host.Ask( pit.Id ).Total() ).toBe( 5 );
			expect( pit.GetComponent( Pit )!.Points ).toBe( 5 );
			// no TypeScript implementation on the board: the container, which
			// binds IArena to C# itself
			expect( host.Ask(
				harness.runtime.Context.World.FindByName( "Board" )!.Id,
			).Total() ).toBe( 7 );
			expect( host.Ask( NoEntity ).Total() ).toBe( 7 );
			expect( () => host.Ask( pit.Id ).Fail( "no" ) )
				.toThrow( "C# Sample.IArena: no" );
			expect( host.Raw( "Sample.IEmpty", 12345, 0 ) )
				.toBe( "0 IEmpty has no method 0" );
		},
	);

	it(
		"without the C# scripts a @FromCSharp field says so when called; an "
			+ "@Inject of a FromCSharp binding is reported (the components "
			+ "run)",
		async () => {
			const failed = vi.spyOn( Logger, "LogException" );
			const harness = await Boot( null );

			expect(
				() => harness.runtime.Context.World.FindByName( "Board" )!
					.GetComponent( Scoreboard )!.Arena.Total(),
			).toThrow(
				"Sample.IArena.Total: The project's C# scripts are not loaded",
			);
			expect(
				failed.mock.calls.some( ( [error] ) => String( error ).includes(
					"The project's C# scripts are not loaded (no .csproj, or "
						+ "it "
					+ "failed "
				+ "to build or load)",
				) ),
			).toBe( true );
		},
	);
} );
