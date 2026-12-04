// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { DataStream } from "@cse/datastream";
import { IArena } from "./Contracts/Arena.contract.ts";
import * as ScriptingApi from "../Source/Index.ts";
import {
	EScriptCommand, CSScriptCommandWriter, CopyBatch, EScriptHook,
	ReadCommands, LinkSlots,
	LoadGzippedWasm,
	LoadScriptsWasm,
	LocalAreas, ReadResults, CSScriptBridge, CSScriptRuntime, ScriptsWasmUrl,
	SlotWriter, TransformStride, WriteResults, WriteValue,
	type IScriptBackend, type IScriptHostWorld, type IScriptSlotTransport,
} from "../Source/Index.ts";

const NoResults = WriteResults( {} );

it( "exports canonical script protocol enums", () => {
	expect( ScriptingApi ).toHaveProperty( "EScriptCommand.Time", 9 );
	expect( ScriptingApi ).toHaveProperty( "EScriptLifecycle.Start", 1 );
	expect( ScriptingApi ).toHaveProperty( "EScriptHook.PhysicsUpdate", 3 );
	expect( ScriptingApi ).toHaveProperty(
		"EScriptOverlapEvent.CollisionExit", 3,
	);
	expect( ScriptingApi ).toHaveProperty( "EScriptLogLevel.Error", 2 );
	for ( const [api, current, legacy] of [
		[ScriptingApi, "EScriptCommand", "Command"],
		[ScriptingApi, "EScriptLifecycle", "Lifecycle"],
		[ScriptingApi, "EScriptHook", "Hook"],
		[ScriptingApi, "EScriptOverlapEvent", "OverlapEvent"],
		[ScriptingApi, "EScriptLogLevel", "LogLevel"],
	] as const ) {
		expect( Reflect.get( api, current ) ).toBe( Reflect.get( api, legacy ) );
	}
} );

it( "exports the command writer under its canonical name", () => {
	expect( ScriptingApi.CSScriptCommandWriter ).toBe(
		ScriptingApi.CommandWriter,
	);
	expect( ScriptingApi.CSScriptCommandWriter.name ).toBe(
		"CSScriptCommandWriter",
	);
} );

/** A DataStream batch (embedded in commands and results). */
const Batch = {
	Numbers: Float64Array.of( 1, 2 ),
	Chars: Uint16Array.of( 65 ),
	Bytes: Uint8Array.of( 1, 2 ),
};

/** A backend that records the commands and answers with nothing. */
function Recorder(): IScriptBackend & { Batches: unknown[][]; } {
	const batches: unknown[][] = [];

	return {
		Names: ["A"],
		Batches: batches,
		Run: ( commands ) => {
			batches.push( ReadCommands( commands.Areas ) );
			return NoResults;
		},
	};
}

const World = ( poses: boolean ): IScriptHostWorld => ( {
	ReadTransform: ( _entity, out, offset ) => {
		out.fill( 0.5, offset, offset + 7 );
		return poses;
	},
	WriteTransform: vi.fn(),
	DestroyEntity: vi.fn(),
	Toast: vi.fn(),
	SetHud: vi.fn(),
	Log: vi.fn(),
	ComponentFailed: vi.fn(),
} );

const Phase = { Elapsed: 2.5, FrameCount: 3, PhysicsStepCount: 4 };

it( "reads Inspector enums only for live managed component ids", () => {
	const read = vi.fn( () => "Running" );
	const scripts = new CSScriptRuntime( { ...Recorder(), ReadInspectorEnum: read }, new DataStream(), World( true ) );
	const id = scripts.Create( 10, "Probe", "Spinner", {} );
	expect( scripts.ReadInspectorEnum( id, "Mode" ) ).toBe( "Running" );
	expect( read ).toHaveBeenCalledExactlyOnceWith( id, "Mode" );
	scripts.Destroy( id, 10 );
	expect( scripts.ReadInspectorEnum( id, "Mode" ) ).toBeNull();
	expect( read ).toHaveBeenCalledOnce();
} );

describe( "ScriptRuntime", () => {
	it( "costs nothing without C# components or messages for C#", () => {
		const backend = Recorder();
		const scripts = new CSScriptRuntime(
			backend,
			new DataStream(),
			World( true ),
		);
		scripts.RunHook( EScriptHook.Update, 0.1, Phase );
		expect( backend.Batches ).toHaveLength( 0 );
		expect( scripts.Names ).toEqual( ["A"] );
	} );

	it(
		"sends one batch per phase: queued commands, time, input (input phase "
			+ "only), transforms, the hook",
		() => {
			const backend = Recorder();
			const scripts = new CSScriptRuntime(
				backend,
				new DataStream(),
				World( true ),
			);
			// more entities than the pose buffer starts with
			const ids = Array.from(
				{ length: 20 },
				( _, entity ) => scripts.Create(
					entity,
					`E${ entity }`,
					"A",
					null,
				),
			);
			scripts.RunHook(
				EScriptHook.Update,
				0.1,
				{
					...Phase,
					Input: {
						Down: [],
						JustPressed: [],
						Values: {},
						Move: [0, 0],
					},
				},
			);
			const kinds = backend.Batches[0]!.map(
				( command ) => ( command as number[] )[0],
			);
			expect( kinds.filter( ( kind ) => kind === EScriptCommand.Create ) )
				.toHaveLength( 20 );
			// no input outside the input phase
			expect( kinds.slice( -3 ) )
				.toEqual( [EScriptCommand.Time, EScriptCommand.Transforms, EScriptCommand.Hook] );
			const transforms = backend.Batches[0]!.at( -2 ) as [
				number,
				Float64Array,
			];
			expect( transforms[1].byteLength ).toBe( 20 * TransformStride * 8 );

			scripts.RunHook(
				EScriptHook.InputUpdate,
				0.1,
				{
					...Phase,
					Input: {
						Down: ["A"],
						JustPressed: [],
						Values: {},
						Move: [1, 0],
					},
				},
			);
			expect(
				backend.Batches[1]!.map(
					( command ) => ( command as number[] )[0],
				),
			).toContain( EScriptCommand.Input );

			// the input as a function: asked only when there is something to
			// send it to
			const take = vi.fn( () => ( {
				Down: [], JustPressed: [], Values: {},
				Move: [0, 0] as [number, number],
			} ) );
			scripts.RunHook( EScriptHook.InputUpdate, 0.1, { ...Phase, Input: take } );
			expect( take ).toHaveBeenCalledTimes( 1 );
			expect(
				backend.Batches[2]!.map(
					( command ) => ( command as number[] )[0],
				),
			).toContain( EScriptCommand.Input );

			// two components on one entity: the entity stays tracked until both
			// are gone
			const second = scripts.Create( 0, "E0", "A", null );
			scripts.Destroy( ids[0]!, 0 );
			expect( scripts.Count ).toBe( 20 );
			scripts.Destroy( second, 0 );
			expect( scripts.Count ).toBe( 19 );
		},
	);

	it( "names a failing component by its class and entity", () => {
		const world = World( true );
		const errors = WriteResults( { Errors: [[1, "boom"], [99, "?"]] } );
		const scripts = new CSScriptRuntime(
			{ Names: [], Run: () => errors },
			new DataStream(),
			world,
		);
		scripts.Create( 5, "Door", "Hinge", null );
		scripts.RunHook( EScriptHook.Update, 0.1, Phase );
		expect( world.ComponentFailed )
			.toHaveBeenCalledWith( "Hinge on \"Door\"", "boom" );
		expect( world.ComponentFailed ).toHaveBeenCalledWith( "#99", "?" );
	} );

	it(
		"the bridge: a call into C# sends the queued commands first, but not "
			+ "while C# runs; a backend without slots can't take calls",
		() => {
			const backend = Recorder();
			let nested = -1;
			// "C#": a bridge of its own, the slots linked both ways
			const ref: { Scripts?: CSScriptRuntime; CSharp?: CSScriptBridge; } = {};
			const toCSharp = LinkSlots( () => ref.CSharp! );
			const fromCSharp = LinkSlots( () => ref.Scripts!.Bridge );
			const both = (
				out: IScriptSlotTransport,
				into: IScriptSlotTransport,
			): IScriptSlotTransport => ( {
				Depths: 8,
				Areas: ( way, d ) => ( way === 0 ? out : into ).Areas( way, d ),
				Call: ( d ) => out.Call( d ),
			} );

			const csharp = ref.CSharp = new CSScriptBridge(
				both( fromCSharp.Caller, toCSharp.Served ),
			);
			csharp.Resolver = () => ( { Total: () => backend.Batches.length } );
			const bridged: IScriptBackend = {
				...backend,
				Run: ( commands ) => {
					const results = backend.Run( commands );

					// in the second phase, C# calls TypeScript (which calls C#
					// back)
					if ( backend.Batches.length === 2 ) {
						expect( csharp.CSharp( IArena ).Total() ).toBe( 0 );
					}
					return results;
				},
				Slots: both( toCSharp.Caller, fromCSharp.Served ),
			};

			const scripts = ref.Scripts = new CSScriptRuntime(
				bridged,
				new DataStream(),
				World( true ),
			);
			scripts.Bridge.Resolver = () => ( {
				Total: () => {
				// queued while C# runs: it waits for the next phase
					scripts.Create( 3, "Late", "A", null );
					nested = scripts.Bridge.CSharp( IArena ).Total();
					return 0;
				},
			} );
			scripts.Create( 1, "Abacus", "A", null );
			// the queued Create is sent before the call
			expect( scripts.Bridge.CSharp( IArena ).Total() ).toBe( 1 );
			expect( scripts.Bridge.CSharp( IArena ).Total() ).toBe( 1 );
			scripts.RunHook( EScriptHook.Update, 0.1, Phase );
			expect( [nested, backend.Batches.length] ).toEqual( [2, 2] );
			scripts.RunHook( EScriptHook.Update, 0.1, Phase );
			expect( backend.Batches ).toHaveLength( 3 );

			const lone = new CSScriptRuntime(
				{ Names: [], Run: () => NoResults },
				new DataStream(),
				World( true ),
			);
			expect( () => lone.Bridge.CSharp( IArena ).Total() )
				.toThrow( "C# Sample.IArena: C# is not connected" );
		},
	);

	it( "entities without a transform (gone) are left out", () => {
		const backend = Recorder();
		const scripts = new CSScriptRuntime(
			backend,
			new DataStream(),
			World( false ),
		);
		scripts.Create( 1, "Gone", "A", null );
		scripts.RunHook( EScriptHook.Update, 0.1, Phase );
		expect(
			backend.Batches[0]!.map(
				( command ) => ( command as number[] )[0],
			),
		).not.toContain( EScriptCommand.Transforms );
	} );

	it(
		"the command writer and the results reader agree with the C# side's "
			+ "format",
		() => {
			const writer = new CSScriptCommandWriter().Destroy( 3 )
				.Hook( EScriptHook.PhysicsUpdate, 0.5 );
			const batch = writer.Take();

			expect(
				[ ...batch.Areas.Numbers.subarray( 0, batch.NumberCount ) ],
			)
				.toEqual( [ 2, EScriptCommand.Destroy, 3, EScriptCommand.Hook, 3, 0.5 ] );
			expect( writer.Count ).toBe( 0 );
			// the next batch goes to the other areas, the first one stays
			writer.Destroy( 8 ).Enabled( 4, true )
				.Event( 4, 1, 9, "Rock" )
				.Stream(
					Batch,
				)
				.Time( 1, 2, 3 )
				.Input( {
					Down: ["Jump"], JustPressed: [], Values: { Fire: 0.5 },
					Move: [1, -1],
				} )
				.Transforms( Float64Array.of( 7, 1, 2, 3, 0, 0, 0, 1 ) )
				.Create( 5, 6, "Box", "Crate", {
					Mass: 2, Solid: true, Tag: "a", Bin: Uint8Array.of( 3 ),
					List: [ null, undefined ], Nested: { X: 1 },
				} );
			expect( batch.Areas.Numbers[0] ).toBe( 2 );
			expect( ReadCommands( writer.Take().Areas ) ).toEqual( [
				[ EScriptCommand.Destroy, 8 ],
				[ EScriptCommand.Enabled, 4, true ],
				[ EScriptCommand.Event, 4, 1, 9, "Rock" ],
				[ EScriptCommand.Stream, Batch ],
				[ EScriptCommand.Time, 1, 2, 3 ],
				[ EScriptCommand.Input, ["Jump"], [], { Fire: 0.5 }, 1, -1 ],
				[
					EScriptCommand.Transforms,
					Float64Array.of( 7, 1, 2, 3, 0, 0, 0, 1 ),
				],
				[ EScriptCommand.Create, 5, 6, "Box", "Crate", {
					Mass: 2, Solid: true, Tag: "a", Bin: Uint8Array.of( 3 ),
					List: [ null, null ], Nested: { X: 1 },
				} ],
			] );
			// a value of another kind: its number
			const other = new SlotWriter( LocalAreas() );

			WriteValue( other, 10n );
			expect( [ ...other.Areas.Numbers.subarray( 0, 2 ) ] )
				.toEqual( [ 1, 10 ] );
			// a batch larger than the slot it goes into: the slot grows
			const big = new CSScriptCommandWriter().Create(
				1,
				2,
				"x".repeat( 300 ),
				"A",
				{
					Bin: new Uint8Array( 300 ),
				},
			)
				.Take();
			const slot = LocalAreas();

			slot.Numbers = new Float64Array( 2 );
			CopyBatch( big, slot );
			expect( [ slot.Numbers.length >= big.NumberCount, slot.Chars[0] ] )
				.toEqual( [ true, "x".charCodeAt( 0 ) ] );
			expect( slot.Bytes.length ).toBeGreaterThanOrEqual( 300 );
			const empty = ReadResults( NoResults );
			expect( empty.Transforms ).toHaveLength( 0 );
			const full = ReadResults( WriteResults( {
				Transforms: Float64Array.of( 1, 2, 3, 4, 5, 6, 7, 8 ),
				Stream: [ Batch ],
				Toasts: ["hi"],
				Hud: [ [ "Score", "3" ] ],
				Logs: [ [ 1, "careful" ] ],
				Destroy: [4],
				Errors: [ [ 2, "boom" ] ],
			} ) );
			expect( full ).toEqual( {
				Transforms: Float64Array.of( 1, 2, 3, 4, 5, 6, 7, 8 ),
				Stream: [ Batch ],
				Toasts: ["hi"],
				Hud: [ [ "Score", "3" ] ],
				Logs: [ [ 1, "careful" ] ],
				Destroy: [4],
				Errors: [ [ 2, "boom" ] ],
			} );
		},
	);
} );

describe( "LoadScriptsWasm", () => {
	// what the runtime registered for C# to import ("cse-bridge")
	type Imports = {
		CallSlot( depth: number, version: number ): number;
		CallFast( depth: number ): number;
		TakeError(): string;
	};
	const imports = new Map<string, Imports>();
	// the slot exports over a heap: numbers at 0 (4), units at 32 (8), bytes
	// at 48 (16); C# doubles the first number and says version 3
	const grown: number[][] = [];
	const SlotExportsOver = ( _heap: Uint8Array ) => ( {
		SlotDepths: () => 1,
		AreaAddress: ( _way: number, _depth: number, kind: number ) => (
			[ 0, 32, 48 ][kind]!
		),
		AreaLength: ( _way: number, _depth: number, kind: number ) => (
			[ 4, 8, 16 ][kind]!
		),
		GrowArea: ( ...args: number[] ) => {
			grown.push( args );
		},
		CallSlot: () => {
			const numbers = new Float64Array( heap.buffer, 0, 1 );

			numbers[0] = numbers[0]! * 2;
			return ( 3 << 1 ) | 1;
		},
	} );
	// the WebAssembly heap: one-byte slots at 0 (incoming) and 1 (outgoing)
	let heap = new Uint8Array( 64 );
	const Exports = (
		start: () => string,
		run: () => number,
	) => ( {
		create: async () => ( {
			getConfig: () => ( { mainAssemblyName: "MyGame" } ),
			localHeapViewU8: () => heap,
			setModuleImports: (
				name: string,
				given: Imports,
			) => {
				imports.set( name, given );
			},
			getAssemblyExports: async () => ( {
				CSEngine: {
					Browser: {
						ScriptExports: {
							Start: start, Run: run,
							...SlotExportsOver( heap ),
						},
					},
				},
			} ),
		} ),
	} );

	it(
		"boots dotnet.js with the gzip loader, starts the host on the game's "
			+ "assembly, and lists its components",
		async () => {
			const run = vi.fn( () => 0 );
			const start = vi.fn( () => "" );
			let loader: ( (
				type: string,
				name: string,
				uri: string,
			) => unknown )
				| null = null;
			const load = vi.fn( async () => ( {
				dotnet: {
					withResourceLoader: ( given: typeof loader ) => {
						loader = given;
						return Exports( start, run );
					},
				},
			} ) );
			const backend = await LoadScriptsWasm( undefined, load );
			expect( load ).toHaveBeenCalledWith( ScriptsWasmUrl );
			expect( start ).toHaveBeenCalledWith( "MyGame" );
			expect( backend.Names ).toEqual( [] );
			// the batch copied into the phase slot (way 2), C# runs it there
			const results = backend.Run(
				new CSScriptCommandWriter().Destroy( 3 )
					.Take(),
			);

			expect( run ).toHaveBeenCalled();
			expect( [ ...results.Numbers.subarray( 0, 3 ) ] )
				.toEqual( [ 1, EScriptCommand.Destroy, 3 ] );
			// .wasm files go through the gzip loader, the rest load as they are
			expect( loader!( "js", "dotnet.js", "/f/dotnet.js" ) )
				.toBeUndefined();
			const fetched = vi.spyOn( globalThis, "fetch" )
				.mockImplementation(
					async () => new Response( null, { status: 404 } ),
				);
			const response = await loader!(
				"wasm",
				"a.wasm",
				"http://h/a.wasm",
			);
			expect( ( response as Response ).status ).toBe( 404 );
			expect( fetched ).toHaveBeenCalledWith( "http://h/a.wasm.gz" );
			fetched.mockRestore();
			await expect(
				LoadScriptsWasm(
					"data:text/javascript,export const dotnet = null",
				),
			).rejects.toThrow();
		},
	);

	it( "in Node (a file: URL) the runtime reads its own files", async () => {
		const start = vi.fn( () => "A,B" );
		const dotnet = {
			...Exports( start, () => 0 ),
			withResourceLoader: vi.fn(),
		};
		const backend = await LoadScriptsWasm(
			"file:///b/dotnet.js",
			async () => ( { dotnet } ),
		);
		expect( dotnet.withResourceLoader ).not.toHaveBeenCalled();
		expect( backend.Names ).toEqual( ["A", "B"] );
	} );

	it(
		"connects the bridge: the slots' areas viewed in the heap (anew when "
			+ "they move or the memory grows), C#'s calls reach the server "
			+ "given "
			+ "to ServeSlots",
		async () => {
			const backend = await LoadScriptsWasm(
				"file:///b/dotnet.js",
				async () => ( {
					dotnet: Exports( () => "", () => 0 ),
				} ),
			);
			const slots = backend.Slots!;
			const areas = slots.Areas( 0, 0 );

			expect( slots.Depths ).toBe( 1 );
			expect( [ areas.Numbers.byteOffset, areas.Numbers.length ] )
				.toEqual( [ 0, 4 ] );
			expect( [ areas.Chars.byteOffset, areas.Bytes.byteOffset ] )
				.toEqual( [ 32, 48 ] );
			// C# answers with the first number doubled, the slot's version 3
			areas.Numbers[0] = 21;
			const answer = slots.Call( 0 );

			expect( [ answer & 1, answer >> 1, areas.Numbers[0] ] )
				.toEqual( [ 1, 3, 42 ] );
			// the version changed: viewed anew; the same: as they are
			const numbers = areas.Numbers;

			areas.Sync( 3 );
			expect( areas.Numbers ).not.toBe( numbers );
			const again = areas.Numbers;

			areas.Sync( 3 );
			expect( areas.Numbers ).toBe( again );
			// an area grown by TypeScript: viewed anew at once
			areas.Grow( "Chars", 100 );
			expect( grown ).toEqual( [ [ 0, 0, 1, 100 ] ] );
			// the memory grew: every view anew
			heap = new Uint8Array( 128 );
			expect( slots.Areas( 1, 0 ).Bytes.buffer ).toBe( heap.buffer );

			const bridge = imports.get( "cse-bridge" )!;

			expect( () => bridge.CallSlot( 0, 0 ) )
				.toThrow( "C# called TypeScript before the bridge was ready" );
			backend.ServeSlots!(
				{ ServeSlot: ( depth, version ) => depth + version },
			);
			expect( bridge.CallSlot( 2, 5 ) ).toBe( 7 );
			// a runtime built before the fast calls: none
			expect( backend.Fast ).toBeNull();
			expect( backend.Hooks ).toBeNull();
		},
	);

	it(
		"fast calls: the pinned numbers viewed as doubles (anew when the "
			+ "memory "
			+ "grew), C#'s fast calls reach the server given to ServeFast",
		async () => {
			let memory = new Uint8Array( 2048 );
			let poseAddress = 512;
			let poseCapacity = 2;
			const hookArgs: number[][] = [];
			const Fast = ( address: number ) => ( {
				create: async () => ( {
					getConfig: () => ( { mainAssemblyName: "MyGame" } ),
					localHeapViewU8: () => memory,
					setModuleImports: ( name: string, given: Imports ) => {
						imports.set( name, given );
					},
					getAssemblyExports: async () => ( {
						CSEngine: {
							Browser: {
								ScriptExports: {
									Start: () => "", Run: () => 0,
									SlotDepths: () => 1,
									CallSlot: () => 0,
									// every area of every slot: one item at
									// 1536
									AreaAddress: () => 1536,
									AreaLength: () => 1,
									GrowArea: () => undefined,
									FastAddress: () => address,
									FastLength: () => 4,
									// C# doubles the number in the slot
									CallFast: () => {
										const n = new Float64Array(
											memory.buffer,
											address,
											1,
										);

										n[0] = n[0]! * 2;
										return 1;
									},
									TakeError: () => "from C#",
									// hook runs: a pose area that moves when
									// it grows
									PosesAddress: () => poseAddress,
									PoseCapacity: () => poseCapacity,
									GrowPoses: ( count: number ) => {
										poseCapacity = count;
										poseAddress += 512;
									},
									// grown in the run when asked for more
									// than there is room for
									// the run's numbers: in memory at 1984
									HookArgsAddress: () => 1984,
									RunHookFast: () => {
										const args = [ ...new Float64Array(
											memory.buffer,
											1984,
											6,
										) ];

										hookArgs.push( args );
										if ( args[5]! > poseCapacity ) {
											poseCapacity = args[5]!;
											poseAddress += 512;
											return args.length | ( 1 << 29 );
										}
										return args.length;
									},
									// the results in the phase slot, its
									// version 4
									TakeResults: () => {
										memory[1536] = 7;
										return 4;
									},
								},
							},
						},
					} ),
				} ),
			} );
			const backend = await LoadScriptsWasm(
				"file:///b/dotnet.js",
				async () => ( { dotnet: Fast( 256 ) } ),
			);
			const fast = backend.Fast!;
			const view = fast.View();

			expect( [ view.length, view.byteOffset, fast.Length, fast.Depths ] )
				.toEqual( [ 8, 256, 4, 1 ] );
			expect( fast.View() ).toBe( view );
			view[0] = 21;
			expect( fast.Call( 0 ) ).toBe( 1 );
			expect( fast.View()[0] ).toBe( 42 );
			expect( fast.TakeError() ).toBe( "from C#" );
			// the memory grew: a new view of the new buffer
			memory = new Uint8Array( 2048 );
			expect( fast.View() ).not.toBe( view );
			expect( fast.View().buffer ).toBe( memory.buffer );

			const bridge = imports.get( "cse-bridge" )!;

			expect( bridge.CallFast( 0 ) ).toBe( 0 );
			expect( bridge.TakeError() )
				.toBe( "C# called TypeScript before the bridge was ready" );
			backend.ServeFast!( {
				ServeFast: ( depth ) => depth + 5,
				TakeError: () => "from TypeScript",
			} );
			expect( bridge.CallFast( 2 ) ).toBe( 7 );
			expect( bridge.TakeError() ).toBe( "from TypeScript" );

			// hook runs: the pose area as doubles, viewed anew when it moved
			const hooks = backend.Hooks!;
			const poses = hooks.Poses();

			expect( [ poses.byteOffset, poses.length ] ).toEqual( [ 512, 16 ] );
			expect( hooks.Poses() ).toBe( poses );
			hooks.Grow( 3 );
			expect( [ hooks.Poses().byteOffset, hooks.Poses().length ] )
				.toEqual( [ 1024, 24 ] );
			expect( hooks.Run( 1, 2, 3, 4, 5, 3 ) ).toBe( 6 );
			// (not asked where it is again: it didn't move)
			expect( hooks.Poses().byteOffset ).toBe( 1024 );
			// a run that grew it: the answer without the flag, the new place
			expect( hooks.Run( 1, 2, 3, 4, 5, 6 ) ).toBe( 6 );
			expect( [ hooks.Poses().byteOffset, hooks.Poses().length ] )
				.toEqual( [ 1536, 48 ] );
			// the numbers went through memory, none as arguments
			expect( hookArgs ).toEqual(
				[ [ 1, 2, 3, 4, 5, 3 ], [ 1, 2, 3, 4, 5, 6 ] ],
			);
			// the memory grew: the numbers' view made again
			memory = new Uint8Array( 4096 );
			hooks.Run( 2, 0.5, 9, 8, 7, 1 );
			expect( hookArgs.at( -1 ) ).toEqual( [ 2, 0.5, 9, 8, 7, 1 ] );
			const taken = hooks.TakeResults();

			expect( [ taken.Numbers.byteOffset, taken.Bytes[0] ] )
				.toEqual( [ 1536, 7 ] );

			// numbers not 8-byte aligned can't be viewed as doubles: none
			const unaligned = await LoadScriptsWasm(
				"file:///b/dotnet.js",
				async () => ( { dotnet: Fast( 3 ) } ),
			);

			expect( unaligned.Fast ).toBeNull();
		},
	);
} );

describe( "LoadGzippedWasm", () => {
	const Gzip = async ( bytes: Uint8Array<ArrayBuffer> ) => new Uint8Array(
		await new Response(
			new Blob( [bytes] ).stream()
				.pipeThrough( new CompressionStream( "gzip" ) ),
		).arrayBuffer(),
	);

	it(
		"inflates the .gz, takes one the server already inflated, and falls "
			+ "back to the .wasm",
		async () => {
			const wasm = Uint8Array.of( 0, 0x61, 0x73, 0x6d, 1, 0, 0, 0 );
			const gz = await Gzip( wasm );
			const get = vi.fn(
				async ( url: string ) => new Response(
					url.includes( "inflated" ) ? wasm : gz,
				),
			) as unknown as typeof fetch;
			const inflated = await LoadGzippedWasm( "/f/a.wasm", get );
			expect( get ).toHaveBeenCalledWith( "/f/a.wasm.gz" );
			expect( new Uint8Array( await inflated.arrayBuffer() ) )
				.toEqual( wasm );
			expect( inflated.headers.get( "Content-Type" ) )
				.toBe( "application/wasm" );
			const already = await LoadGzippedWasm( "/f/inflated.wasm", get );
			expect( new Uint8Array( await already.arrayBuffer() ) )
				.toEqual( wasm );
			// no .gz (a Debug build): the .wasm itself
			const plain = vi.fn(
				async ( url: string ) => ( url.endsWith( ".gz" )
					? new Response( null, { status: 404 } )
					: new Response( wasm ) ),
			) as unknown as typeof fetch;
			expect(
				new Uint8Array(
					await ( await LoadGzippedWasm(
						"/f/b.wasm",
						plain,
					) ).arrayBuffer(),
				),
			).toEqual( wasm );
			expect( plain ).toHaveBeenLastCalledWith( "/f/b.wasm" );
			// something else for the .gz (a dev server's index.html): the .wasm
			const html = vi.fn( async ( url: string ) => new Response(
				url.endsWith( ".gz" ) ? "<!doctype html>" : wasm,
			) ) as unknown as typeof fetch;
			const fallback = await LoadGzippedWasm( "/f/t.wasm", html );
			expect( new Uint8Array( await fallback.arrayBuffer() ) )
				.toEqual( wasm );
		},
	);
} );
