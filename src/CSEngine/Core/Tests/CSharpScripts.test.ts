// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Contract } from "@cse/di";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ResolvedConfig, ViteDevServer } from "vite";
import {
	LocalAreas, ReadValue, SlotReader, SlotWriter, WriteValue,
	type SlotAreas, type StreamBatch,
} from "@cse/datastream";
import {
	EScriptCommand, EScriptHook, Implements, EScriptLifecycle, EScriptLogLevel,
	EScriptOverlapEvent, ReadCommands,
	TransformStride, WriteResults, type IScriptBackend, type FScriptLogMetadata,
} from "@cse/scripting";
import { CreateRegistry, Harness } from "./Harness";
import {
	Comp,
	Ent,
	type FSceneManifest,
} from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { CSharp, CSharpComponent } from "../Source/Engine/Components/CSharp";
import { Component } from "../Source/Engine/Core/Component";
import { CSInputService } from "../Source/Engine/Services/InputService";
import { Logger } from "../Source/Logging/Logger";
import { ELogType } from "../Source/Logging/LogType";
import {
	EInputEvtType,
	ERenderMsg,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import { HarnessInput } from "./InputFixture";
import { ScriptsWasmUrl } from "../Source/Workers/Common/ScriptsWasmUrl";
import { CSharpProjectIn } from "../BuildTools/ProjectPlugin";
import {
	BuildScripts, ScriptsBundleDirectory, ScriptsWasmPlugin,
	ScriptsWasmUrlPrefix, type FBuildRunCommand,
} from "../BuildTools/ScriptsWasmPlugin";

type Batch = unknown[][];

interface Answer {
	Transforms?: number[];
	Stream?: StreamBatch[];
	Toasts?: string[];
	Hud?: [string, string][];
	Logs?: [EScriptLogLevel, string][];
	Destroy?: number[];
	Errors?: [number, string][];
	LogMetadata?: FScriptLogMetadata[];
	ErrorMetadata?: FScriptLogMetadata[];
}

/**
 * The .NET side played by the test: records each batch, answers with what the
 * test queued.
 */
class FakeHost implements IScriptBackend {
	public CoordinateVersion?: 1 | 2;

	public LogMetadataVersion?: 1 | 2;

	public readonly Names = ["Mover", "Game.Mover"];

	public readonly Batches: Batch[] = [];

	public Next: Answer = {};

	public Run( commands: SlotWriter ): SlotAreas {
		this.Batches.push( ReadCommands( commands.Areas ) );
		const answer = this.Next;
		this.Next = {};
		return WriteResults( {
			...answer,
			Transforms: new Float64Array( answer.Transforms ?? [] ),
		} );
	}

	/** The commands of every batch, flattened, as [kind, ...]. */
	public get Commands(): Batch {
		return this.Batches.flat();
	}

	public Kinds( batch = this.Batches.length - 1 ): number[] {
		return this.Batches[batch]!.map( ( command ) => command[0] as number );
	}
}

/** A DataStream batch of [kind, tag, value?] entries. */
function Entries( ...entries: [number, string, unknown?][] ): StreamBatch {
	const w = new SlotWriter( LocalAreas() );

	w.Number( entries.length );
	for ( const [kind, tag, value] of entries ) {
		w.Number( kind );
		w.String( tag );
		if ( kind === 2 ) {
			WriteValue( w, value );
		}
	}
	return w.ToBatch();
}

/** A DataStream batch's entries, as [kind, tag, value?]. */
function ReadEntries( batch: StreamBatch ): unknown[][] {
	const r = new SlotReader( batch );

	return r.Array( () => {
		const kind = r.Number();
		const tag = r.String();

		return kind === 2 ? [ kind, tag, ReadValue( r ) ] : [ kind, tag ];
	} );
}

class Probe extends Component {
}

const Scene: FSceneManifest = {
	id: "csharp",
	name: "C#",
	description: "",
	entities: [
		Ent(
			"Cart",
			[CSharp( "Mover", { Speed: 2 } ), Comp( Probe )],
			{ position: [1, 2, 3], localEntityId: "cart" },
		),
		Ent( "Wall", [Comp( Probe )] ),
	],
};

async function Boot( load: ( () => Promise<IScriptBackend> ) | null ): Promise<
	Harness
> {
	const harness = new Harness(
		new SceneRegistry().Register( Scene ),
		undefined,
		undefined,
		undefined,
		undefined,
		load,
	);
	await harness.BootToScene();
	return harness;
}

const Frame = ( harness: Harness, id = 1 ) => harness.render.Receive(
	{ type: ERenderMsg.FrameRequest, frameId: id },
);

afterEach( () => {
	vi.restoreAllMocks();
} );

describe( "C# components in the game logic runtime", () => {
	it(
		"resolves C# contracts from an entity before the current container",
		async () => {
			const service = Contract<object>( "ScriptTestService" );

			@Implements( service )
			class ServiceComponent extends Component {
			}

			const { runtime } = await Boot( async () => new FakeHost() );
			const { World, Container, Scripts } = runtime.Context;
			const cart = World.FindByName( "Cart" )!;
			const wall = World.FindByName( "Wall" )!;
			const component = cart.AddComponent( new ServiceComponent() );
			const fallback = {};
			const resolve = vi.spyOn( Container!, "TryResolve" )
				.mockReturnValue( fallback );

			expect( Scripts!.Bridge.Resolver( service, cart.Id ) )
				.toBe( component );
			expect( resolve ).not.toHaveBeenCalled();
			expect( Scripts!.Bridge.Resolver( service, wall.Id ) )
				.toBe( fallback );
			expect( Scripts!.Bridge.Resolver( service, -1 ) ).toBe( fallback );
			expect( resolve ).toHaveBeenCalledWith( service );
		},
	);

	it( "reads and writes Blender poses for a version-2 assembly", async () => {
		const host = new FakeHost();
		host.CoordinateVersion = 2;
		const harness = await Boot( async () => host );
		Frame( harness );
		const entity = harness.runtime.Context.World.FindByName( "Cart" )!;
		const poses = host.Commands.find(
			c => c[0] === EScriptCommand.Transforms,
		)![1] as Float64Array;

		expect( [...poses.slice( 1, 4 )] ).toEqual( [1, -3, 2] );
		host.Next = { Transforms: [entity.Id, 4, -6, 9, .5, -.5, .5, .5] };
		Frame( harness );
		expect( entity.Transform.Position.ToTuple() ).toEqual( [4, -6, 9] );
		expect( entity.Transform.Rotation.ToTuple() )
			.toEqual( [.5, -.5, .5, .5] );
	} );

	it(
		"the perf probe times each frame, each physics step and each call into "
			+ "C#",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			harness.runtime.Perf.Take();
			Frame( harness );
			harness.Step( [] );
			const taken = harness.runtime.Perf.Take();

			expect( taken["logic"] ).toHaveLength( 1 );
			expect( taken["step"] ).toHaveLength( 1 );
			// input, update, UI in the frame; the physics hook in the step
			expect( taken["csharp"] ).toHaveLength( 4 );
		},
	);

	it(
		"a C# component is created with its fields and transform, woken, "
			+ "started, then run in each phase after TypeScript",
		async () => {
			const host = new FakeHost();
			const info = vi.spyOn( Logger, "LogInfo" );
			const harness = await Boot( async () => host );
			expect( info )
				.toHaveBeenCalledWith(
					"[GameLogicRuntime] C# components: Mover",
				);
			Frame( harness );

			const commands = host.Commands;
			const create = commands.find(
				( c ) => c[0] === EScriptCommand.Create,
			)!;
			expect( create.slice( 2 ) )
				.toEqual(
					[
						harness.runtime.Context.World.FindByName( "Cart" )!.Id,
						"Cart",
						"Mover",
						{ Speed: 2 },
					],
				);
			const transforms = commands.find(
				( c ) => c[0] === EScriptCommand.Transforms,
			)![1] as Float64Array;
			expect( [ ...transforms.slice( 1, 4 ) ] ).toEqual( [1, 2, 3] );
			expect(
				commands.filter( ( c ) => c[0] === EScriptCommand.Lifecycle )
					.map( ( c ) => c[2] ),
			).toEqual( [EScriptLifecycle.Awake, EScriptLifecycle.Start] );
			// one batch per phase of the frame: input (with the input), update,
			// UI
			const hooks = host.Batches.slice( -3 )
				.map( ( batch ) => batch.at( -1 )![1] );
			expect( hooks )
				.toEqual(
					[
						EScriptHook.InputUpdate,
						EScriptHook.Update,
						EScriptHook.UIUpdate,
					],
				);
			expect( host.Kinds( host.Batches.length - 3 ) )
				.toContain( EScriptCommand.Input );
			expect( host.Kinds() ).not.toContain( EScriptCommand.Input );

			harness.Step( [] );
			expect( host.Batches.at( -1 )!.at( -1 )![1] )
				.toBe( EScriptHook.PhysicsUpdate );
		},
	);

	it(
		"reads bounded collection snapshots for the uniquely addressed managed "
			+ "component",
		async () => {
			const read = vi.fn().mockReturnValueOnce( "{\"level\":42}" )
				.mockReturnValueOnce( "[false,true]" )
				.mockReturnValueOnce( "42" )
				.mockReturnValueOnce( "invalid" )
				.mockReturnValueOnce( "[1e400]" )
				.mockReturnValueOnce( "false" )
				.mockReturnValueOnce( JSON.stringify( "live" ) );
			const host = Object.assign(
				new FakeHost(),
				{ ReadInspectorCollection: read },
			);
			const { runtime: { Context: { Scenes, World } } } = await Boot(
				async () => host,
			);
			const scriptId = World.FindByName( "Cart" )!
				.GetComponent( CSharpComponent )!.ScriptId;
			const capture = () => Scenes.CaptureInspectorField(
				"csharp",
				0,
				"cart",
				"Mover",
				"Scores",
				true,
			);
			expect(
				Scenes.CaptureInspectorField(
					"csharp",
					0,
					"other",
					"Mover",
					"Scores",
					true,
				),
			).toBeNull();
			expect( read ).not.toHaveBeenCalled();
			expect( capture() ).toEqual( { value: { level: 42 } } );
			expect( read ).toHaveBeenLastCalledWith( scriptId, "Scores" );
			expect( capture() ).toEqual( { value: [false, true] } );
			expect( capture() ).toEqual( { value: 42 } );
			expect( capture() ).toBeNull();
			expect( capture() ).toBeNull();
			expect( capture() ).toEqual( { value: false } );
			expect( capture() ).toEqual( { value: "live" } );
		},
	);

	it(
		"applies what C# gives back: moves, HUD, toasts, logs, failures, "
			+ "destroyed entities",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			const cart = harness.runtime.Context.World.FindByName( "Cart" )!;
			const managed = vi.spyOn( Logger, "LogManaged" );
			const id = cart.GetComponent( CSharpComponent )!.ScriptId;
			host.Next = {
				Transforms: [
					cart.Id,
					5,
					6,
					7,
					0,
					1,
					0,
					0,
					999,
					0,
					0,
					0,
					0,
					0,
					0,
					1,
				],
				Toasts: ["hello"],
				Hud: [ [ "score", "3" ] ],
				Logs: [
					[EScriptLogLevel.Info, "i"],
					[EScriptLogLevel.Warning, "w"],
					[EScriptLogLevel.Error, "e"],
				],
				Errors: [[id, "boom"]],
				Destroy: [cart.Id, 12345],
			};
			Frame( harness );

			expect( cart.LegacyTransform.Position.ToTuple() )
				.toEqual( [5, 6, 7] );
			expect( cart.LegacyTransform.Rotation.Y ).toBe( 1 );
			expect(
				harness.UiMessages( EUiMsg.Toast ).map( ( t ) => t["message"] ),
			)
				.toContain( "hello" );
			expect( managed )
				.toHaveBeenCalledWith( ELogType.Info, "[C#] i", undefined );
			expect( managed )
				.toHaveBeenCalledWith( ELogType.Warning, "[C#] w", undefined );
			expect( managed )
				.toHaveBeenCalledWith( ELogType.Error, "[C#] e", undefined );
			expect( managed )
				.toHaveBeenCalledWith(
					ELogType.Error,
					"[C#] Mover on \"Cart\": boom",
					undefined,
				);
			expect( cart.IsDestroyed ).toBe( true );
			// its C# component was told
			Frame( harness, 2 );
			expect(
				host.Commands.some(
					( c ) => c[0] === EScriptCommand.Destroy && c[1] === id,
				),
			).toBe( true );
			expect( harness.runtime.Context.Scripts!.Count ).toBe( 0 );
		},
	);

	it(
		"keeps a C# caller file and line in the runtime log",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			const caller = "C:/Games/Moon/Source/Player.cs(14): careful";
			const managed = vi.spyOn( Logger, "LogManaged" );
			host.LogMetadataVersion = 1;
			const warned = vi.spyOn( console, "warn" )
				.mockImplementation( () => undefined );

			host.Next = {
				Logs: [
					[EScriptLogLevel.Info, caller],
					[EScriptLogLevel.Warning, caller],
					[EScriptLogLevel.Error, caller],
				],
				LogMetadata: [1, 2, 3].map(
					() => ( {
						SourceFile: "C:/Games/Moon/Source/Player.cs",
						SourceLine: 14,
					} ),
				),
			};
			Frame( harness );
			for ( const level of [
				ELogType.Info,
				ELogType.Warning,
				ELogType.Error,
			] ) {
				expect( managed )
					.toHaveBeenCalledWith(
						level,
						`[C#] ${ caller }`,
						{
							SourceFile: "C:/Games/Moon/Source/Player.cs",
							SourceLine: 14,
						},
					);
			}
			expect( warned.mock.calls.some(
				( call ) => String( call[0] ).includes( caller ),
			) ).toBe( true );
		},
	);

	it(
		"keeps a C# exception stack in the runtime log",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			const cart = harness.runtime.Context.World.FindByName( "Cart" )!;
			const managed = vi.spyOn( Logger, "LogManaged" );
			host.LogMetadataVersion = 1;
			const id = cart.GetComponent( CSharpComponent )!.ScriptId;
			const text = "InvalidOperationException: broken\n"
				+ "   at Faulty.Update() in "
				+ "C:/Games/Moon/Source/Player.cs:line 14";

			host.Next = {
				Errors: [[id, text]],
				ErrorMetadata: [{ Stack: text.split( "\n" )[1]! }],
			};
			Frame( harness );
			expect( managed ).toHaveBeenCalledWith(
				ELogType.Error, `[C#] Mover on "Cart": ${ text }`,
				{ Stack: text.split( "\n" )[1]! },
			);
		},
	);

	it(
		"filters managed categories through the common logger without losing "
			+ "caller metadata",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			const warned = vi.spyOn( console, "warn" )
				.mockImplementation( () => undefined );
			const managed = vi.spyOn( Logger, "LogManaged" );
			const source = { SourceFile: "Player.cs", SourceLine: 14 };
			host.LogMetadataVersion = 2;
			Logger.SetMinimumLevel( "Gameplay", ELogType.Error );
			try {
				host.Next = {
					Logs: [
						[EScriptLogLevel.Warning, "filtered-managed-category"],
						[EScriptLogLevel.Warning, "kept-managed-category"],
						[EScriptLogLevel.Warning, "fallback-managed-category"],
					],
					LogMetadata: [
						{ ...source, Category: "Gameplay" },
						{ ...source, Category: "Physics" },
						{ ...source, Category: "invalid category" },
					],
				};
				Frame( harness );
				expect( managed ).toHaveBeenCalledWith(
					ELogType.Warning, "[C#] kept-managed-category",
					{ ...source, Category: "Physics" },
				);
				const lines = warned.mock.calls.map(
					call => String( call[0] ),
				);
				expect(
					lines.some(
						line => line.includes( "filtered-managed-category" ),
					),
				).toBe( false );
				expect(
					lines.some(
						line => line.includes( "kept-managed-category" ),
					),
				).toBe( true );
				expect(
					lines.some(
						line => line.includes( "fallback-managed-category" ),
					),
				).toBe( true );
			} finally {
				Logger.ClearMinimumLevels();
			}
		},
	);
	it( "forwards collisions, triggers, enable and disable", async () => {
		const host = new FakeHost();
		const harness = await Boot( async () => host );
		const world = harness.runtime.Context.World;
		const cart = world.FindByName( "Cart" )!;
		const wall = world.FindByName( "Wall" )!;
		const component = cart.GetComponent( CSharpComponent )!;
		component.OnTriggerEnter( wall );
		component.OnTriggerExit( wall );
		component.OnCollisionEnter( wall );
		component.OnCollisionExit( wall );
		cart.Active = false;
		cart.Active = true;
		Frame( harness );
		const events = host.Commands.filter(
			( c ) => c[0] === EScriptCommand.Event,
		)
			.map( ( c ) => [c[2], c[3], c[4]] );
		expect( events ).toEqual( [
			[EScriptOverlapEvent.TriggerEnter, wall.Id, "Wall"],
			[EScriptOverlapEvent.TriggerExit, wall.Id, "Wall"],
			[EScriptOverlapEvent.CollisionEnter, wall.Id, "Wall"],
			[EScriptOverlapEvent.CollisionExit, wall.Id, "Wall"],
		] );
		expect(
			host.Commands.filter( ( c ) => c[0] === EScriptCommand.Enabled )
				.map( ( c ) => c[2] ),
		).toEqual( [false, true] );
		expect( component.Class ).toBe( "Mover" );
	} );

	it(
		"TypeScript and C# share the DataStream: messages for C# go with the "
			+ "next phase, C#'s arrive here",
		async () => {
			const host = new FakeHost();
			const harness = await Boot( async () => host );
			const stream = harness.runtime.Context.Stream;
			const got: unknown[] = [];
			stream.Subscribe( "Pong", ( value ) => got.push( value ) );
			// C# subscribes to Ping and sends a Pong
			host.Next = {
				Stream: [ Entries( [ 0, "Ping" ], [ 2, "Pong", { N: 2 } ] ) ],
			};
			Frame( harness );
			expect( got ).toEqual( [{ N: 2 }] );
			stream.Publish( "Ping", { N: 1 } );
			Frame( harness, 2 );
			const sent = host.Batches.flat()
				.filter( ( c ) => c[0] === EScriptCommand.Stream )
				.map( ( c ) => ReadEntries( c[1] as StreamBatch ) );
			expect( sent ).toContainEqual( [[2, "Ping", { N: 1 }]] );
		},
	);

	it(
		"a DataStream subscriber that throws is logged, the others still get "
			+ "the message",
		async () => {
			const harness = await Boot( null );
			const exceptions = vi.spyOn( Logger, "LogException" )
				.mockImplementation( () => {
				} );
			const after = vi.fn();
			harness.runtime.Context.Stream.Subscribe( "T", () => {
				throw new Error( "subscriber" );
			} );
			harness.runtime.Context.Stream.Subscribe( "T", after );
			harness.runtime.Context.Stream.Publish( "T", 1 );
			expect( after ).toHaveBeenCalled();
			expect( exceptions )
				.toHaveBeenCalledWith(
					expect.any( Error ),
					"[DataStream] a subscriber failed:",
				);
		},
	);

	it(
		"C# scripts that fail to load: the scene still runs, the C# components "
			+ "say why",
		async () => {
			const exceptions = vi.spyOn( Logger, "LogException" );
			const errors = vi.spyOn( Logger, "LogError" );
			const harness = await Boot( async () => {
				throw new Error( "no dotnet.js" );
			} );
			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "csharp" );
			expect( harness.runtime.Context.Scripts ).toBeNull();
			expect( exceptions )
				.toHaveBeenCalledWith(
					expect.any( Error ),
					"[GameLogicRuntime] the C# scripts failed to load:",
				);
			expect(
				harness.UiMessages( EUiMsg.Toast )
					.some(
						( t ) => String( t["message"] )
							.includes( "C# scripts failed to load" ),
					),
			).toBe( true );
			expect(
				errors.mock.calls.some(
					( [message] ) => message.includes(
						"\"Mover\" on \"Cart\" is a C# component",
					),
				),
			).toBe( true );
			// its hooks do nothing without a runtime
			const cart = harness.runtime.Context.World.FindByName( "Cart" )!;
			cart.GetComponent( CSharpComponent )!.OnTriggerEnter( cart );
			Frame( harness );
		},
	);

	it(
		"a project without C# scripts loads no .NET runtime and lists no "
			+ "components",
		async () => {
			const info = vi.spyOn( Logger, "LogInfo" );
			const harness = await Boot( null );
			expect( harness.runtime.Context.Scripts ).toBeNull();
			expect(
				info.mock.calls.some(
					( [message] ) => message.includes( "C# components" ),
				),
			).toBe( false );

			const empty = await Boot(
				async () => ( { Names: [], Run: () => WriteResults( {} ) } ),
			);
			expect( empty.runtime.Context.Scripts!.Names ).toEqual( [] );
		},
	);

	it( "C# writes to an entity that is already gone are dropped", async () => {
		const host = new FakeHost();
		const harness = await Boot( async () => host );
		const wall = harness.runtime.Context.World.FindByName( "Wall" )!;
		wall.Destroy();
		Frame( harness );
		host.Next = { Transforms: [wall.Id, 1, 1, 1, 0, 0, 0, 1] };
		Frame( harness, 2 );
		expect( wall.LegacyTransform.Position.X ).toBe( 0 );
		expect( TransformStride ).toBe( 8 );
	} );
} );

describe(
	"the Blank template: a TypeScript component listening to a C# one",
	() => {
		it(
			"CLandingToast shows each \"Ball.Landed\" BallWatcher publishes, "
				+ "until "
			+ "it is destroyed",
			async () => {
				const host = new FakeHost();
				const harness = new Harness(
					CreateRegistry(),
					undefined,
					undefined,
					undefined,
					undefined,
					async () => host,
				);
				await harness.BootToScene();
				Frame( harness );
				expect(
					host.Commands.some(
						( c ) => c[0] === EScriptCommand.Create
							&& c[4] === "BallWatcher",
					),
				).toBe( true );
				const stream = harness.runtime.Context.Stream;
				stream.Publish( "Ball.Landed", { Count: 2, Height: 3.25 } );
				expect(
					harness.UiMessages( EUiMsg.Toast )
						.map( ( t ) => t["message"] ),
				)
					.toContain( "Landing 2, from 3.3 m" );
				harness.runtime.Context.World.DestroyAll();
				expect( stream.SubscriberCount( "Ball.Landed" ) ).toBe( 0 );
			},
		);
	},
);

describe( "InputService.Snapshot (what C# sees)", () => {
	it(
		"lists the pressed and just pressed actions, the values above 0 and "
			+ "the move vector",
		() => {
			const input = new CSInputService();
			input.System.Install( HarnessInput() );
			input.CapturePlayerInput = true;
			input.Handle( { kind: EInputEvtType.KeyDown, code: "Space" } );
			input.Handle( { kind: EInputEvtType.KeyDown, code: "KeyD" } );
			const snapshot = input.Snapshot();
			expect( snapshot.Down.sort() ).toEqual( ["Jump", "MoveRight"] );
			expect( snapshot.JustPressed.sort() )
				.toEqual( ["Jump", "MoveRight"] );
			expect( snapshot.Values ).toEqual( { Jump: 1, MoveRight: 1 } );
			expect( snapshot.Move ).toEqual( [1, 0] );
			// the same snapshot, written again: released keys gone, a
			// diagonal kept at length 1
			input.Handle( { kind: EInputEvtType.KeyUp, code: "Space" } );
			input.Handle( { kind: EInputEvtType.KeyDown, code: "KeyS" } );
			const again = input.Snapshot();

			expect( again ).toBe( snapshot );
			expect( again.Values ).toEqual( { MoveRight: 1, MoveBack: 1 } );
			expect( again.Move[0] ).toBeCloseTo( Math.SQRT1_2, 6 );
			expect( again.Move[1] ).toBeCloseTo( Math.SQRT1_2, 6 );
		},
	);
} );

describe( "ScriptsWasmUrl", () => {
	it(
		"is the dev server's root path in dev and outside a built site, else "
			+ "next to the assets folder",
		() => {
			expect( ScriptsWasmUrl( undefined, false ) )
				.toBe( "/scripts-wasm/_framework/dotnet.js" );
			expect( ScriptsWasmUrl( "https://h/run/assets/w.js", true ) )
				.toBe( "/scripts-wasm/_framework/dotnet.js" );
			expect( ScriptsWasmUrl( "https://h/run/assets/w.js", false ) )
				.toBe( "https://h/run/scripts-wasm/_framework/dotnet.js" );
		},
	);
} );

describe( "a project's C# scripts at build time", () => {
	const Folder = ( files: string[] ) => {
		const directory = mkdtempSync( join( tmpdir(), "cse-scripts-" ) );

		for ( const file of files ) {
			writeFileSync( join( directory, file ), "" );
		}
		return directory;
	};

	it.each( [ "development", "test", "production" ] )(
		"copies the matching managed runtime and symbols in %s", ( mode ) => {
			const directory = Folder( [ "Game.csproj" ] );
			const managed = mode === "development" ? "Debug" : "Release";
			const bundle = ScriptsBundleDirectory( directory, managed );

			mkdirSync( bundle, { recursive: true } );
			writeFileSync( join( bundle, "dotnet.js" ), managed );
			writeFileSync( join( bundle, "Game.pdb" ), "portable symbols" );
			const run = vi.fn<FBuildRunCommand>( () => ( {
				status: 0, stdout: "", stderr: "",
			} ) );
			const plugin = ScriptsWasmPlugin( {
				Directory: directory, CSharp: "Game.csproj", Run: run,
			} );

			( plugin.configResolved as ( value: unknown ) => void )( {
				command: "build", mode, root: directory,
				build: { outDir: "dist" },
				logger: { info: vi.fn(), error: vi.fn() },
			} );
			( plugin.writeBundle as () => void )();
			expect( run.mock.lastCall![1] ).toContain( managed );
			expect( readFileSync( join( directory, "dist", "scripts-wasm",
				"_framework", "dotnet.js" ), "utf8" ) ).toBe( managed );
			expect( readFileSync( join( directory, "dist", "scripts-wasm",
				"_framework", "Game.pdb" ), "utf8" ) )
				.toBe( "portable symbols" );
		},
	);

	it(
		"the project's .csproj is the one at its root; two are an error",
		() => {
			expect( CSharpProjectIn( Folder( ["Game.cseproject"] ) ) )
				.toBeNull();
			expect(
				CSharpProjectIn( Folder( ["Game.csproj", "Game.cseproject"] ) ),
			).toBe( "Game.csproj" );
			expect(
				() => CSharpProjectIn( Folder( ["A.csproj", "B.csproj"] ) ),
			)
				.toThrow( /more than one \.csproj/ );
		},
	);

	it(
		"builds Debug for dev and publishes Release for a build; reports what "
			+ "failed",
		() => {
			const run = vi.fn<FBuildRunCommand>(
				() => ( {
					status: 0,
					stdout: "",
					stderr: "",

				} ),
			);
			expect( BuildScripts( "/p", "G.csproj", "Debug", run ) ).toBeNull();
			expect( run )
				.toHaveBeenLastCalledWith(
					"dotnet",
					[
						"publish", "G.csproj", "-c", "Debug", "-nologo", "-v:q",
						expect.stringMatching( /^-p:CseGameBuildRoot=/ ),
					],
					{ cwd: "/p", encoding: "utf8" },
				);
			BuildScripts( "/p", "G.csproj", "Release", run );
			expect( run.mock.lastCall![1][0] ).toBe( "publish" );
			// the build's engine modules: the scripts' CSE_MODULE_* constants
			BuildScripts( "/p", "G.csproj", "Debug", run, [ "Engine", "X" ] );
			expect( run.mock.lastCall![1].at( -1 ) )
				.toBe( "-p:CSEngineModules=Engine%3BX" );

			const first = run.mock.lastCall![1][6]!;
			expect( first.startsWith(
				"-p:CseGameBuildRoot=" + resolve( "/p", "Saved/Cache/Managed" ),
			) ).toBe( true );
			BuildScripts( "/q", "G.csproj", "Debug", run );
			expect( run.mock.lastCall![1][6] ).not.toBe( first );
			BuildScripts( "/p", "Other.csproj", "Debug", run );
			expect( run.mock.lastCall![1][6] ).not.toBe( first );
			BuildScripts( "/p", "G.csproj", "Release", run );
			expect( run.mock.lastCall![1][6] ).toBe( first );

			const failing: FBuildRunCommand = () => ( {
				status: 1,
				stdout: "a.cs(1,1): error CS1002: ; expected\nother",
				stderr: "",

			} );
			expect( BuildScripts( "/p", "G.csproj", "Debug", failing ) )
				.toBe( "a.cs(1,1): error CS1002: ; expected" );
			const silent: FBuildRunCommand = () => ( {
				status: 1,
				stdout: "",
				stderr: "",

			} );
			expect( BuildScripts( "/p", "G.csproj", "Debug", silent ) )
				.toBe( "dotnet publish failed" );
			const missing: FBuildRunCommand = () => ( {
				status: null,
				stdout: "",
				stderr: "",
				error: new Error( "ENOENT" ),
			} );
			expect( BuildScripts( "/p", "G.csproj", "Debug", missing ) )
				.toMatch( /dotnet could not run \(ENOENT\)/ );
			expect( ScriptsBundleDirectory( "/p", "Release" ) )
				.toBe(
					join(
						"/p/Binaries/Scripts/Release/net10.0/browser-wasm",
						"AppBundle/_framework",
					),
				);
		},
	);

	it(
		"the plugin builds and serves the scripts in dev, rebuilding on a .cs "
			+ "change, and copies them into a build",
		async () => {
			const directory = Folder( ["Game.csproj"] );
			const debugBundle = ScriptsBundleDirectory( directory, "Debug" );
			mkdirSync( debugBundle, { recursive: true } );
			writeFileSync( join( debugBundle, "dotnet.js" ), "// runtime" );
			const run = vi.fn<FBuildRunCommand>(
				() => ( {
					status: 0,
					stdout: "",
					stderr: "",

				} ),
			);
			const logger = { info: vi.fn(), error: vi.fn() };
			const plugin = ScriptsWasmPlugin(
				{ Directory: directory, CSharp: "Game.csproj", Run: run },
			);
			const configResolved = plugin.configResolved as (
				c: ResolvedConfig,
			) => void;
			configResolved(
				{
					command: "serve",
					logger,
					root: directory,
					build: { outDir: "dist" },
				} as unknown as ResolvedConfig,
			);

			const use = vi.fn();
			const listeners: ( ( file: string ) => void )[] = [];
			const send = vi.fn();
			await ( plugin.configureServer as ( s: ViteDevServer ) => Promise<
				void
			> )( {
				middlewares: { use },
				watcher: {
					add: vi.fn(),
					on: ( _: string, listener: ( file: string ) => void ) => (
						listeners.push( listener )
					),
				},
				ws: { send },
			} as unknown as ViteDevServer );
			await vi.waitFor(
				() => expect( logger.info ).toHaveBeenCalledTimes( 1 ),
			);
			expect( run.mock.calls[0]![1][0] ).toBe( "publish" );
			expect( use ).toHaveBeenCalledTimes( 1 );
			listeners[0]!( join( directory, "Source/Game.cs" ) );
			await vi.waitFor(
				() => expect( send )
					.toHaveBeenCalledWith( { type: "full-reload" } ),
			);
			// not C#: nothing
			listeners[0]!( join( directory, "Source/Game.ts" ) );
			listeners[0]!( "/elsewhere/Other.cs" ); // not the project's
			expect( send ).toHaveBeenCalledTimes( 1 );

			run.mockReturnValueOnce(
				{ status: 1, stdout: "error X", stderr: "" },
			);
			listeners[0]!( join( directory, "Source/Game.cs" ) );
			await vi.waitFor(
				() => expect( logger.error.mock.lastCall![0] )
					.toContain( "did not build" ),
			);
			expect( send ).toHaveBeenCalledTimes( 1 );

			( plugin.closeBundle as () => void )();
			configResolved(
				{
					command: "build",
					logger,
					root: directory,
					build: { outDir: "dist" },
				} as unknown as ResolvedConfig,
			);
			( plugin.writeBundle as () => void )();
			expect( run.mock.lastCall![1][0] ).toBe( "publish" );
			// no bundle where the build should have left it: said
			expect( logger.error.mock.lastCall![0] )
				.toContain( "left nothing" );
			// a bundle, and an absolute outDir (the desktop app's builds):
			// copied there
			const bundle = ScriptsBundleDirectory( directory, "Release" );
			mkdirSync( bundle, { recursive: true } );
			writeFileSync( join( bundle, "dotnet.js" ), "// runtime" );
			const out = mkdtempSync( join( tmpdir(), "cse-site-" ) );
			( plugin.closeBundle as () => void )();
			configResolved(
				{
					command: "build",
					logger,
					root: directory,
					build: { outDir: out },
				} as unknown as ResolvedConfig,
			);
			( plugin.writeBundle as () => void )();
			const logs = join( directory, "Saved", "Logs" );
			const buildLog = join( logs, "Build.log" );
			expect( readFileSync( buildLog, "utf8" ) )
				.toContain( "built Game.csproj (Release)" );
			expect(
				readFileSync(
					join( out, "scripts-wasm/_framework/dotnet.js" ),
					"utf8",
				),
			).toBe( "// runtime" );
			expect( logger.info.mock.lastCall![0] )
				.toBe( `scripts-wasm: copied into ${ out }/scripts-wasm` );
			run.mockReturnValueOnce(
				{ status: 1, stdout: "error Y", stderr: "" },
			);
			( plugin.writeBundle as () => void )();
			expect( readFileSync( buildLog, "utf8" ) ).toContain( "error Y" );
			expect( readFileSync( join( logs, "Build.1.log" ), "utf8" ) )
				.toContain( "built Game.csproj (Release)" );
			expect( ScriptsWasmUrlPrefix ).toBe( "/scripts-wasm/_framework/" );
		},
	);

	it( "without a .csproj the plugin does not build scripts", () => {
		const run = vi.fn<FBuildRunCommand>();
		const plugin = ScriptsWasmPlugin(
			{ Directory: "/p", CSharp: null, Run: run },
		);
		( plugin.configResolved as ( c: ResolvedConfig ) => void )(
			{ command: "build" } as unknown as ResolvedConfig,
		);
		( plugin.configureServer as ( s: ViteDevServer ) => void )(
			{ middlewares: { use: vi.fn() } } as unknown as ViteDevServer,
		);
		( plugin.writeBundle as () => void )();
		expect( run ).not.toHaveBeenCalled();
	} );
} );
