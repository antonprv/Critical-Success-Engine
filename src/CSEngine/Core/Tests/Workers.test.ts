/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The worker entry modules ("shells"): each one wires `self`'s messages to the
// engine pieces. Tests give them a fake `self`, import them fresh, and talk to
// them exactly the way the main thread and the other workers do.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	EAudioMsg,
	EGameLogicMsg,
	EPhysicsMsg,
	EPhysState,
	ERenderMsg,
	ERendOpType,
	ESdfMsg,
	ESoundAction,
	ESoundType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import { FakePort } from "./Harness";
import { SilenceConsole } from "./helpers";

type Listener = ( event: { data: unknown; } ) => void;

/** A stand-in for a worker's global scope. */
class FakeSelf {
	public readonly location = { hostname: "test.invalid" };

	public onmessage: Listener | null = null;

	public readonly posted: {
		message: unknown;
		transfer?: Transferable[] | undefined;
	}[] = [];

	private readonly _listeners: Record<string, Listener[]> = {};

	public postMessage( message: unknown, transfer?: Transferable[] ): void {
		this.posted.push( { message, transfer } );
	}

	public addEventListener( type: string, listener: Listener ): void {
		( this._listeners[type] ??= [] ).push( listener );
	}

	public Send( data: unknown ): void {
		this.onmessage?.( { data } );
		for ( const listener of this._listeners["message"] ?? [] ) {
			listener( { data } );
		}
	}
}

let fakeSelf: FakeSelf;
beforeEach( () => {
	vi.resetModules();
	fakeSelf = new FakeSelf();
	vi.stubGlobal( "self", fakeSelf );
	vi.useFakeTimers(
		{
			toFake: [
				"setTimeout",
				"clearTimeout",
				"setInterval",
				"clearInterval",
			],
		},
	);
} );
afterEach( () => {
	vi.useRealTimers();
	vi.doUnmock( "../Source/Engine/Runtime/GameLogicRuntime" );
	vi.doUnmock( "../Source/Workers/Audio/AudioBank" );
	vi.doUnmock( "../Source/Workers/Physics/PhysicsWasmLoader" );
	vi.doUnmock( "../Source/Workers/Physics/PhysicsWorld" );
	vi.doUnmock( "virtual:cse/part/CsRender" );
	vi.doUnmock( "virtual:cse/part/SdfRender" );
	vi.doUnmock( "@cse/sdf" );
	vi.doUnmock( "@cse/sdf/csr" );
} );

const flush = async (): Promise<void> => {
	for ( let i = 0; i < 5; i++ ) {
		await Promise.resolve();
	}
};

describe( "UiWorker", () => {
	it(
		"creates the UI controller on init and routes both directions; "
			+ "messages before init are ignored",
		async () => {
			await import( "../Source/Workers/UiWorker" );
			// no controller yet
			expect(
				() => fakeSelf.Send(
					{ type: EUiMsg.PointerLock, locked: true },
				),
			).not.toThrow();

			const gameLogic = new FakePort();
			fakeSelf.Send( { type: EUiMsg.Init, gameLogicPort: gameLogic } );

			gameLogic.Receive(
				{
					type: EUiMsg.Scenes,
					scenes: [{ id: "a", name: "A", description: "" }],
				},
			);
			const patches = fakeSelf.posted.map(
				( p ) => p.message as {
					type: EUiMsg;
					patch?: { menu?: { scenes?: unknown[]; }; };
				},
			);
			expect(
				patches.some(
					( m ) => m.type === EUiMsg.State
					&& m.patch?.menu?.scenes?.length === 1,
				),
			).toBe( true );

			// booting is over: the menu takes picks now
			gameLogic.Receive( { type: EUiMsg.LoadFinished, sceneId: "a" } );
			fakeSelf.Send( { type: EUiMsg.SelectScene, sceneId: "a" } );
			expect( gameLogic.sent )
				.toContainEqual( { type: EUiMsg.LoadScene, sceneId: "a" } );

			// a plugins' batch passed on with its buffers moved, both ways
			const batch = {
				Numbers: new Float64Array( 1 ),
				Chars: new Uint16Array( 1 ),
				Bytes: new Uint8Array( 1 ),
			};

			gameLogic.Receive( { type: EUiMsg.Channel, batch } );
			expect( fakeSelf.posted.at( -1 ) ).toEqual( {
				message: { type: EUiMsg.Channel, batch },
				transfer: [
					batch.Numbers.buffer, batch.Chars.buffer, batch.Bytes.buffer,
				],
			} );
			fakeSelf.Send( { type: EUiMsg.Channel, batch } );
			expect( gameLogic.sent.at( -1 ) )
				.toEqual( { type: EUiMsg.Channel, batch } );
		},
	);
} );

describe( "GameLogicWorker", () => {
	function MockRuntime(
		boot: () => Promise<void> = () => Promise.resolve(),
	) {
		const instances: {
			ports: unknown;
			channels: unknown;
			storage: { Backend: string; };
			data: { Ids: string[]; };
			Context: {
				Scenes: { CurrentSceneId: string | null; IsLoading: boolean; };
				Input: { CapturePlayerInput: boolean; };
			};
			scripts: ( () => Promise<unknown> ) | null;
			maps: readonly { id: string; }[];
			handled: unknown[];
			OnGameplayWorkersNeeded: ( sceneId: string ) => void;
			OnFramePauseReady: ( token: number ) => void;
		}[] = [];
		vi.doMock( "../Source/Engine/Runtime/GameLogicRuntime", () => ( {
			CSGameLogicRuntime: class {
				public handled: unknown[] = [];

				public readonly Context = {
					Scenes: { CurrentSceneId: null as string | null, IsLoading: true },
					Input: { CapturePlayerInput: false },
				};

				public constructor(
					public ports: unknown,
					_scenes: unknown,
					public channels: unknown,
					_input: unknown,
					public storage: unknown,
					public data: unknown,
					public scripts: unknown,
					_installers: unknown,
					public maps: readonly { id: string; }[],
				) {
					instances.push( this as never );
				}

				public Boot = boot;

				public HandleMainMessage( message: unknown ): void {
					this.handled.push( message );
				}
			},
		} ) );
		return instances;
	}

	it(
		"listens with addEventListener, never self.onmessage: dotnet.js (the "
			+ "C# scripts) would take the worker for a plain one and hang",
		async () => {
			const instances = MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			expect( fakeSelf.onmessage ).toBeNull();
			// Import starts async module loads. Finish boot before the next
			// test resets the module cache beneath those dynamic imports.
			fakeSelf.Send( {
				type: EGameLogicMsg.Init,
				renderPort: new FakePort(),
				physicsPort: new FakePort(),
				audioPort: new FakePort(),
				uiPort: new FakePort(),
			} );
			await vi.waitFor( () => expect( instances ).toHaveLength( 1 ),
				{ timeout: 30_000 } );
			const perf = ( globalThis as unknown as {
				__csePerf: { Info(): unknown; };
			} ).__csePerf;

			expect( perf.Info() ).toEqual( {
				readinessVersion: 1, sceneId: null, loading: true, playing: false,
			} );
			instances[0]!.Context.Scenes.CurrentSceneId = "level";
			instances[0]!.Context.Scenes.IsLoading = false;
			expect( perf.Info() ).toEqual( {
				readinessVersion: 1, sceneId: "level", loading: false, playing: false,
			} );
			instances[0]!.Context.Input.CapturePlayerInput = true;
			expect( perf.Info() ).toEqual( {
				readinessVersion: 1, sceneId: "level", loading: false, playing: true,
			} );
			instances[0]!.OnGameplayWorkersNeeded( "level" );
			expect( fakeSelf.posted.at( -1 )?.message ).toEqual( {
				type: "gameplay-workers-needed", sceneId: "level",
			} );
			instances[0]!.OnFramePauseReady( 17 );
			expect( fakeSelf.posted.at( -1 )?.message ).toEqual( {
				type: "frame-pause-ready", token: 17,
			} );
		},
	);

	it( "waits for boot and shares exit preparation between concurrent callers", async () => {
		const boot = vi.fn<() => Promise<void>>();
		let finishBoot!: () => void;
		boot.mockImplementation( () => new Promise( resolve => {
			finishBoot = resolve;
		} ) );
		MockRuntime( boot );
		const { CSModuleManager } = await import( "../Source/Engine/Modules/ModuleManager" );
		const prepare = vi.spyOn( CSModuleManager.prototype, "PrepareForExit" )
			.mockResolvedValueOnce( undefined )
			.mockRejectedValueOnce( new Error( "Could not flush settings" ) );
		await import( "../Source/Workers/GameLogicWorker" );
		const requestExit = () => {
			const reply = { postMessage: vi.fn(), close: vi.fn() };
			fakeSelf.Send( { type: EGameLogicMsg.PrepareForExit, reply } );
			return reply;
		};
		const early = requestExit();
		await vi.waitFor( () => expect( early.close ).toHaveBeenCalledOnce() );
		expect( early.postMessage ).toHaveBeenCalledExactlyOnceWith( "Error: Game has not started" );
		expect( prepare ).not.toHaveBeenCalled();

		fakeSelf.Send( {
			type: EGameLogicMsg.Init, renderPort: new FakePort(), uiPort: new FakePort(),
		} );
		await vi.waitFor( () => expect( boot ).toHaveBeenCalledOnce() );
		const first = requestExit();
		const second = requestExit();
		await flush();
		expect( prepare ).not.toHaveBeenCalled();
		expect( first.postMessage ).not.toHaveBeenCalled();
		expect( second.postMessage ).not.toHaveBeenCalled();
		finishBoot();
		await vi.waitFor( () => expect( second.close ).toHaveBeenCalledOnce() );
		expect( prepare ).toHaveBeenCalledOnce();
		for ( const reply of [first, second] ) {
			expect( reply.postMessage ).toHaveBeenCalledExactlyOnceWith( null );
			expect( reply.close ).toHaveBeenCalledOnce();
		}
		const retry = requestExit();
		await vi.waitFor( () => expect( retry.close ).toHaveBeenCalledOnce() );
		expect( prepare ).toHaveBeenCalledTimes( 2 );
		expect( retry.postMessage ).toHaveBeenCalledExactlyOnceWith( "Error: Could not flush settings" );
	} );

	it( "hands the SDF worker's port to the runtime when there is one", async () => {
		const instances = MockRuntime();
		await import( "../Source/Workers/GameLogicWorker" );
		const sdfPort = new FakePort();
		fakeSelf.Send( {
			type: EGameLogicMsg.Init,
			renderPort: new FakePort(),
			physicsPort: new FakePort(),
			audioPort: new FakePort(),
			uiPort: new FakePort(),
			sdfPort,
		} );
		await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
		expect( ( instances[0]!.ports as { sdf: unknown; } ).sdf ).toBe( sdfPort );
	} );

	it( "gives the runtime no audio or physics port in a build without those modules", async () => {
		const instances = MockRuntime();
		await import( "../Source/Workers/GameLogicWorker" );
		fakeSelf.Send( {
			type: EGameLogicMsg.Init,
			renderPort: new FakePort(),
			uiPort: new FakePort(),
		} );
		await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
		expect( instances[0]!.ports ).not.toHaveProperty( "audio" );
		expect( instances[0]!.ports ).not.toHaveProperty( "physics" );
	} );

	it( "starts in the scene the page asks for (?scene=); none: the first", async () => {
		const instances = MockRuntime();
		await import( "../Source/Workers/GameLogicWorker" );
		const ports = { renderPort: new FakePort(), physicsPort: new FakePort(), audioPort: new FakePort(), uiPort: new FakePort() };
		// (the desktop's native physics: in another process, copied to)
		fakeSelf.Send( { type: EGameLogicMsg.Init, ...ports, physicsRemote: true, startScene: "coins" } );
		await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
		expect( ( instances[0] as unknown as { StartScene: string | null; } ).StartScene ).toBe( "coins" );
		expect( instances[0]!.ports ).toMatchObject( { physicsRemote: true } );
	} );

	it(
		"starts the engine's modules, then builds the runtime with the four "
			+ "ports; messages sent meanwhile wait, earlier ones are dropped",
		async () => {
			const instances = MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			// before init: dropped
			fakeSelf.Send( { type: EGameLogicMsg.Input, event: {} } );

			const ports = {
				renderPort: new FakePort(),
				physicsPort: new FakePort(),
				audioPort: new FakePort(),
				uiPort: new FakePort(),
			};
			fakeSelf.Send( { type: EGameLogicMsg.Init, ...ports } );
			// while the modules load: queued
			fakeSelf.Send(
				{ type: EGameLogicMsg.Input, event: { kind: 1, code: "KeyA" } },
			);
			await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
			expect( instances[0]!.ports )
				.toEqual(
					{
						render: ports.renderPort,
						physics: ports.physicsPort,
						physicsRemote: false,
						audio: ports.audioPort,
						ui: ports.uiPort,
					},
				);
			// The player's settings storage: IndexedDB in a browser; here (no
			// IndexedDB) memory, and the log says so.
			expect( instances[0]!.storage.Backend ).toBe( "Memory" );
			// The runtime carries this thread's plugin channels (the Engine
			// module's).
			const {
				CSModuleManager,
			} = await import( "../Source/Engine/Modules/ModuleManager" );
			expect( instances[0]!.channels )
				.toBe(
					CSModuleManager.Get()
						.GetModuleChecked<
						{ Channels: unknown; }
							& import( "../Source/Engine/Modules/ModuleManager" ).Module
					>( "Engine" ).Channels,
				);
			expect( instances[0]!.handled )
				.toEqual(
					[
						{
							type: EGameLogicMsg.Input,
							event: { kind: 1, code: "KeyA" },
						},
					],
				);

			fakeSelf.Send(
				{ type: EGameLogicMsg.Input, event: { kind: 1, code: "KeyW" } },
			);
			expect( instances[0]!.handled ).toHaveLength( 2 );
		},
	);

	it( "logs a failed boot instead of losing it", async () => {
		const log = SilenceConsole();
		MockRuntime( () => Promise.reject( new Error( "no scenes" ) ) );
		await import( "../Source/Workers/GameLogicWorker" );
		fakeSelf.Send(
			{
				type: EGameLogicMsg.Init,
				renderPort: new FakePort(),
				physicsPort: new FakePort(),
				audioPort: new FakePort(),
				uiPort: new FakePort(),
			},
		);
		// (with no server here the data assets can't be fetched either: that is
		// logged too, before)
		await vi.waitFor(
			() => expect( log.error.mock.calls.map( ( c ) => String( c[0] ) ) )
				.toEqual(
					expect.arrayContaining(
						[
							expect.stringContaining(
								"[GameLogicWorker] boot failed:",
							),
						],
					),
				),
		);
	} );

	it(
		"the template game modules register map components and the "
			+ "worker passes the map catalog to the runtime",
		async () => {
			const {
				SceneRegistry,
			} = await import( "../Source/Engine/Scenes/SceneRegistry" );
			const register = vi.spyOn( SceneRegistry.prototype, "RegisterMapComponent" );
			const instances = MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			const {
				CSModuleManager,
			} = await import( "../Source/Engine/Modules/ModuleManager" );
			fakeSelf.Send( {
				type: EGameLogicMsg.Init,
				renderPort: new FakePort(),
				physicsPort: new FakePort(),
				uiPort: new FakePort(),
			} );
			await vi.waitFor( () => expect( instances ).toHaveLength( 1 ),
				{ timeout: 30_000 } );
			// Games Sample is made of the templates' game modules; the first is
			// the primary one. Games Sample is made of the templates' game
			// modules, plus the UI plugin's game-thread half (its page half
			// stays on the page).
			expect( CSModuleManager.Get().QueryModules()
				.map( ( m ) => [m.Name, m.IsLoaded] ) ).toEqual( [
				// the engine's modules (Games Sample has all of them)
				["Engine", true], ["Physics", true], ["Sdf", true],
				["CSharpScripting", true], ["Audio", true], ["CSRender", true],
				["BlankSample", true],
				["FirstPersonSample", true], ["CoinHuntSample", true],
				["ThirdPersonSample", true], ["TopDownSample", true],
				["UIHost", false], ["UIGame", true],
			] );
			expect( register.mock.calls.map( ( [type] ) => type ) ).toEqual(
				expect.arrayContaining( [
					"FixedCamera", "StrategyCamera", "Coin",
					"CLandingToast", "CFpsHud", "CGameRules", "CPadCounter",
					"CSharpComponent", "RigidBody", "SdfBody", "SdfWorm",
					"JumpOnSpace", "PlatformMover", "Shooter", "TriggerZone",
				] ),
			);
			expect( instances[0]!.maps.map( ( { id } ) => id ) ).toEqual( [
				"bouncing-ball", "character-test", "coin-hunt",
				"third-person", "top-down",
			] );
		},
	);

	it(
		"with IndexedDB there, the player's settings live in it and nothing is "
			+ "warned about",
		async () => {
			const log = SilenceConsole();
			const { indexedDB } = await import( "fake-indexeddb" );
			vi.stubGlobal( "indexedDB", indexedDB );
			const instances = MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			fakeSelf.Send(
				{
					type: EGameLogicMsg.Init,
					renderPort: new FakePort(),
					physicsPort: new FakePort(),
					audioPort: new FakePort(),
					uiPort: new FakePort(),
				},
			);
			await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
			expect(
				( instances[0] as unknown as {
					storage: { Backend: string; };
				} ).storage.Backend,
			).toBe( "IndexedDB" );
			expect(
				log.warn.mock.calls.map( ( c ) => String( c[0] ) )
					.filter( ( m ) => m.includes( "kept in memory" ) ),
			).toEqual( [] );
		},
	);

	it(
		"loads the project's data assets from the page's address before the "
			+ "game starts; one that fails is logged by name",
		async () => {
			const log = SilenceConsole();
			const fetched: string[] = [];
			vi.stubGlobal( "fetch", vi.fn( async ( url: string ) => {
				fetched.push( url );
				return url.endsWith( "CoinHuntRules.csedata" )
					? { ok: false, status: 404, text: async () => "" }
					: {
						ok: true,
						status: 200,
						text: async () => "{ \"Type\": \"X\", \"Values\": {} }",
					};
			} ) );
			const instances = MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			fakeSelf.Send(
				{
					type: EGameLogicMsg.Init,
					renderPort: new FakePort(),
					physicsPort: new FakePort(),
					audioPort: new FakePort(),
					uiPort: new FakePort(),
					baseUrl: "https://games.example/starfall/",
				},
			);
			await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
			expect( fetched )
				.toContain(
					"https://games.example/starfall/data/FirstPersonView.csedata",
				);
			expect( instances[0]!.data.Ids ).toContain( "CoinHuntRules" );
			expect( log.error.mock.calls.map( ( c ) => String( c[0] ) ) )
				.toEqual(
					expect.arrayContaining(
						[
							expect.stringContaining(
								"[GameLogicWorker] Data asset "
									+ "\"CoinHuntRules\" "
								+ "(https://games.example/starfall/data/CoinHuntRules.csedata): HTTP 404",
							),
						],
					),
				);
		},
	);

	it(
		"logs the modules that failed to start and the plugins that could not "
			+ "be enabled",
		async () => {
			const log = SilenceConsole();
			vi.doMock( "../Source/Project", async ( original ) => {
				const real = await original<
					typeof import( "../Source/Project" )
				>();

				return {
					...real,
					GameProject: {
						...real.GameProject,
						Plugins: [{ Name: "Ghost", Enabled: true }],
						Modules: [
							...real.GameProject.Modules,
							{
								Name: "Broken",
								Type: "Runtime",
								LoadingPhase: "Default",
								Load: () => Promise.reject(
									new Error( "404" ),
								),
							},
						],
					},
				};
			} );
			MockRuntime();
			await import( "../Source/Workers/GameLogicWorker" );
			await vi.waitFor(
				() => expect(
					log.error.mock.calls.map( ( c ) => String( c[0] ) ),
				)
					.toEqual( expect.arrayContaining( [
						expect.stringContaining(
							"[GameLogicWorker] The project enables \"Ghost\", "
								+ "which is not "
					+ "installed",
						),
						expect.stringContaining(
							"[GameLogicWorker] Module \"Broken\" failed to "
								+ "load: Its code "
					+ "could not be loaded: 404",
						),
					] ) ),
			);
			vi.doUnmock( "../Source/Project" );
		},
	);
} );

describe( "GameLogicWorker with C# scripts", () => {
	it( "gives the runtime a loader for the project's C# scripts (the Games Sample has some), at the dev server's path", async () => {
		const load = vi.fn( async () => ( { Names: [], Run: () => new Uint8Array() } ) );
		vi.doMock( "@cse/scripting", async ( original ) => ( {
			...await original<typeof import( "@cse/scripting" )>(),
			LoadScriptsWasm: load,
		} ) );
		const instances: { scripts: ( () => Promise<unknown> ) | null; }[] = [];
		vi.doMock( "../Source/Engine/Runtime/GameLogicRuntime", () => ( {
			CSGameLogicRuntime: class {
				public scripts: ( () => Promise<unknown> ) | null;

				public constructor( ...args: unknown[] ) {
					this.scripts = args[6] as never;
					instances.push( this );
				}

				public Boot = () => Promise.resolve();

				public HandleMainMessage(): void {
				}
			},
		} ) );
		await import( "../Source/Workers/GameLogicWorker" );
		fakeSelf.Send( {
			type: EGameLogicMsg.Init,
			renderPort: new FakePort(),
			physicsPort: new FakePort(),
			audioPort: new FakePort(),
			uiPort: new FakePort(),
		} );
		await vi.waitFor( () => expect( instances ).toHaveLength( 1 ), { timeout: 30_000 } );
		await instances[0]!.scripts!();
		expect( load ).toHaveBeenCalledWith( "/scripts-wasm/_framework/dotnet.js" );
		vi.doUnmock( "@cse/scripting" );
	} );
	it( "a project without C# scripts gets no loader", async () => {
		vi.doMock( "../Source/Project", async ( original ) => ( {
			...await original<typeof import( "../Source/Project" )>(),
			HasCSharpScripts: false,
		} ) );
		const scripts: unknown[] = [];
		vi.doMock( "../Source/Engine/Runtime/GameLogicRuntime", () => ( {
			CSGameLogicRuntime: class {
				public constructor( ...args: unknown[] ) {
					scripts.push( args[6] );
				}

				public Boot = () => Promise.resolve();

				public HandleMainMessage(): void {
				}
			},
		} ) );
		await import( "../Source/Workers/GameLogicWorker" );
		fakeSelf.Send( {
			type: EGameLogicMsg.Init,
			renderPort: new FakePort(),
			physicsPort: new FakePort(),
			audioPort: new FakePort(),
			uiPort: new FakePort(),
		} );
		await vi.waitFor( () => expect( scripts ).toEqual( [null] ), { timeout: 30_000 } );
		vi.doUnmock( "../Source/Project" );
	} );
	it( "nor does a build without the CSharpScripting module", async () => {
		vi.doMock( "virtual:cse/part/CSharpGameLogic", () => ( { Part: null } ) );
		const scripts: unknown[] = [];
		vi.doMock( "../Source/Engine/Runtime/GameLogicRuntime", () => ( {
			CSGameLogicRuntime: class {
				public constructor( ...args: unknown[] ) {
					scripts.push( args[6] );
				}

				public Boot = () => Promise.resolve();

				public HandleMainMessage(): void {
				}
			},
		} ) );
		await import( "../Source/Workers/GameLogicWorker" );
		fakeSelf.Send( {
			type: EGameLogicMsg.Init,
			renderPort: new FakePort(),
			physicsPort: new FakePort(),
			uiPort: new FakePort(),
		} );
		await vi.waitFor( () => expect( scripts ).toEqual( [null] ), { timeout: 30_000 } );
		vi.doUnmock( "virtual:cse/part/CSharpGameLogic" );
	} );
} );

describe( "AudioWorker", () => {
	async function Start( resolve: ( id: string ) => unknown ) {
		vi.doMock(
			"../Source/Workers/Audio/AudioBank",
			() => ( { CSAudioBank: class {
				public Resolve = vi.fn(
					( id: string ) => Promise.resolve( resolve( id ) ),
				);
			} } ),
		);
		await import( "../Source/Workers/AudioWorker" );
		const gameLogic = new FakePort();
		fakeSelf.Send( { type: EAudioMsg.Init, gameLogicPort: gameLogic } );
		return gameLogic;
	}

	it(
		"decoded sounds go to the main thread with their channel buffers "
			+ "transferred",
		async () => {
			const left = new Float32Array( [0.1] ),
				right = new Float32Array( [0.2] );
			const gameLogic = await Start(
				() => ( {
					kind: ESoundType.Pcm,
					sampleRate: 48000,
					channels: [left, right],
				} ),
			);
			gameLogic.Receive(
				{
					action: ESoundAction.PlaySound,
					soundId: "coin",
					position: [1, 2, 3],
				},
			);
			await flush();

			expect( fakeSelf.posted[0]!.message )
				.toMatchObject(
					{
						action: ESoundAction.PlaySound,
						soundId: "coin",
						position: [1, 2, 3],
						sound: { kind: ESoundType.Pcm },
					},
				);
			expect( fakeSelf.posted[0]!.transfer )
				.toEqual( [left.buffer, right.buffer] );
		},
	);

	it(
		"encoded sounds transfer their single buffer; unknown sounds and other "
			+ "actions send nothing",
		async () => {
			const data = new ArrayBuffer( 4 );
			const gameLogic = await Start(
				( id ) => ( id === "known"
					? { kind: ESoundType.Encoded, data }
					: null ),
			);
			gameLogic.Receive(
				{ action: ESoundAction.PlaySound, soundId: "unknown" },
			);
			gameLogic.Receive( { action: 99, soundId: "known" } );
			gameLogic.Receive(
				{ action: ESoundAction.PlaySound, soundId: "known" },
			);
			await flush();

			expect( fakeSelf.posted ).toHaveLength( 1 );
			expect( fakeSelf.posted[0]!.transfer ).toEqual( [data] );
		},
	);

	it( "ignores messages it does not know", async () => {
		await Start( () => null );
		expect( () => fakeSelf.Send( { type: "something-else" } ) ).not
			.toThrow();
	} );
} );

describe( "AudioBank", () => {
	async function Bank( options: { offline?: unknown; } = {} ) {
		if ( "offline" in options ) {
			( fakeSelf as unknown as {
				OfflineAudioContext?: unknown;
			} ).OfflineAudioContext = options.offline;
		}
		const {
			CSAudioBank,
		} = await import( "../Source/Workers/Audio/AudioBank" );
		const bank = new CSAudioBank();
		( bank as unknown as {
			_soundUrls: Record<string, string>;
		} )._soundUrls["coin"] = "/assets/audio/coin.wav";
		const fetchMock = vi.fn(
			() => Promise.resolve(
				new Response( new Uint8Array( [1, 2, 3, 4] ) ),
			),
		);
		vi.stubGlobal( "fetch", fetchMock );
		return { bank, fetchMock };
	}

	it(
		"a sound with no registered URL is reported and resolves to nothing",
		async () => {
			const log = SilenceConsole();
			const { bank } = await Bank();
			expect( await bank.Resolve( "missing" ) ).toBeNull();
			expect( String( log.warn.mock.calls[0]![0] ) )
				.toContain( "no URL registered for sound \"missing\"" );
		},
	);

	it(
		"without in-worker decoding the raw file is handed over (a copy - the "
			+ "cache keeps its own), fetched only once",
		async () => {
			const { bank, fetchMock } = await Bank();
			const first = await bank.Resolve( "coin" );
			const second = await bank.Resolve( "coin" );
			expect( first ).toMatchObject( { kind: ESoundType.Encoded } );
			expect(
				[...new Uint8Array( ( first as { data: ArrayBuffer; } ).data )],
			).toEqual( [1, 2, 3, 4] );
			expect( ( first as { data: ArrayBuffer; } ).data ).not
				.toBe( ( second as { data: ArrayBuffer; } ).data );
			expect( fetchMock ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"decodes in the worker when it can, and serves copies of the decoded "
			+ "channels from then on",
		async () => {
			const decodeAudioData = vi.fn(
				() => Promise.resolve(
					{
						numberOfChannels: 2,
						sampleRate: 44100,
						getChannelData: ( i: number ) => new Float32Array(
							[i, i],
						),
					},
				),
			);
			const offline = vi.fn( function ( this: unknown ) {
				return { decodeAudioData };
			} );
			const { bank, fetchMock } = await Bank( { offline } );

			const first = await bank.Resolve( "coin" ) as {
				kind: ESoundType;
				sampleRate: number;
				channels: Float32Array[];
			};
			const second = await bank.Resolve( "coin" ) as {
				channels: Float32Array[];
			};
			expect( first.kind ).toBe( ESoundType.Pcm );
			expect( first.sampleRate ).toBe( 44100 );
			expect( first.channels.map( ( c ) => [...c] ) )
				.toEqual( [[0, 0], [1, 1]] );
			// a fresh copy each time (they get transferred away)
			expect( second.channels[1] ).not.toBe( first.channels[1] );
			expect( decodeAudioData ).toHaveBeenCalledTimes( 1 );
			expect( fetchMock ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"falls back to the raw file when in-worker decoding fails",
		async () => {
			const log = SilenceConsole();
			const offline = vi.fn( function ( this: unknown ) {
				return {
					decodeAudioData: () => Promise.reject(
						new Error( "unsupported" ),
					),
				};
			} );
			const { bank } = await Bank( { offline } );
			expect( await bank.Resolve( "coin" ) )
				.toMatchObject( { kind: ESoundType.Encoded } );
			expect( String( log.warn.mock.calls[0]![0] ) )
				.toContain( "falling back to main-thread decode" );
		},
	);
} );

describe( "PhysicsWorker", () => {
	class World {
		public static instances: World[] = [];

		public applied: unknown[] = [];

		public created: unknown;

		public stepError: Error | null = null;

		public steps = 0;

		public readonly RenderPoses = {
			Count: 1,
			Data: new Float64Array( [2, 42, 7, 1, 2, 3, 0, 0, 0, 1] ),
		};

		public readonly RenderPoseBasis = "legacy";

		public sdf: unknown[] = [];

		public OnSdfReset: ( () => void ) | null = null;

		public constructor( public bridge: unknown ) {
			World.instances.push( this );
		}

		public CreateWorld( settings: unknown ): void {
			this.created = settings;
			this.OnSdfReset?.();
		}

		/** Rebuilt chunks waiting: one a "chunks" message with Queued set. */
		public queued: number[] = [];

		public deadlines: number[] = [];

		private _taken: number[] = [];

		public HandleSdf( message: unknown ): void {
			this.sdf.push( message );

			const chunks = message as { Type: string; Epoch: number; Queued?: boolean; };

			if ( chunks.Type === "chunks" ) {
				( chunks.Queued ? this.queued : this._taken ).push( chunks.Epoch );
			}
		}

		public get SdfQueued(): number {
			return this.queued.length;
		}

		public ApplySdf( deadline: number ): void {
			this.deadlines.push( deadline );
			this._taken.push( this.queued.shift()! );
		}

		public TakeSdfTaken(): number[] {
			return this._taken.splice( 0 );
		}

		public ApplyBatch(
			commands: unknown,
			_length: number,
			_objects: unknown,
			reply: ( m: unknown ) => void,
		): void {
			this.applied.push( commands );
			if ( commands === "ask" ) {
				reply( {
					state: EPhysState.QueryResult,
					count: 0,
					results: new Float64Array( 1 ),
					buffers: null,
				} );
			}
			reply( { state: EPhysState.SyncAck, token: 1 } );
		}

		public returned: ArrayBuffer[] = [];

		public ReturnBuffers( buffers: ArrayBuffer[] ): void {
			this.returned.push( ...buffers );
		}

		public answersBack: ArrayBuffer[] = [];

		public ReturnAnswerBuffers( buffers: ArrayBuffer[] ): void {
			this.answersBack.push( ...buffers );
		}

		public ReadStepPhases(): Float64Array {
			return new Float64Array( [0.5, 1, 2, 3] );
		}

		public sdfState: unknown = undefined;

		public Step(): unknown {
			if ( this.stepError ) {
				throw this.stepError;
			}
			this.steps++;
			return {
				step: this.steps,
				...this.sdfState !== undefined ? { sdfState: this.sdfState } : {},
				renderVersion: 7,
				bodyCount: 0,
				bodies: new ArrayBuffer( 8 ),
				characterCount: 0,
				characters: new ArrayBuffer( 8 ),
				overlaps: this.steps === 2 ? new Int32Array( [1, 2, 1] ) : null,
			};
		}
	}

	let clock = 0;
	async function Start( load: () => Promise<unknown> ) {
		World.instances = [];
		clock = 0;
		vi.spyOn( performance, "now" ).mockImplementation( () => clock );
		vi.doMock(
			"../Source/Workers/Physics/PhysicsWasmLoader",
			() => ( { CSPhysicsWasmLoader: class {
				public Load = load;
			} } ),
		);
		vi.doMock(
			"../Source/Workers/Physics/PhysicsWorld",
			() => ( { CSPhysicsWorldBridge: World } ),
		);
		await import( "../Source/Workers/PhysicsWorker" );
		const gameLogic = new FakePort();

		return gameLogic;
	}
	const init = ( port: FakePort ): void => fakeSelf.Send(
		{
			type: EPhysicsMsg.Init,
			gameLogicPort: port,
			settings: { gravity: [0, -20, 0] },
			fixedTimestepMs: 10,
		},
	);
	const advance = ( ms: number ): void => {
		clock += ms; vi.advanceTimersByTime( ms );
	};
	const steps = ( port: FakePort ) => ( port.sent as {
		state: EPhysState;
	}[] ).filter( ( m ) => m.state === EPhysState.Step );

	it( "sends bounded direct snapshots, scene epochs and failures without blocking simulation", async () => {
		for ( const copied of [false, true] ) {
			const port = await Start( () => Promise.resolve( {} ) );
			const render = new FakePort();

			fakeSelf.Send( { type: EPhysicsMsg.Init, gameLogicPort: port, renderPort: render,
				...copied ? { renderCopiesBuffers: true } : {},
				settings: { gravity: [0, -20, 0] }, fixedTimestepMs: 10 } );
			await flush();
			expect( render.sent[0] ).toEqual( { Type: "reset", Epoch: 1 } );
			for ( let i = 0; i < 25; i++ ) {
				advance( 10 );
			}
			const snapshots = render.sent.filter( ( item ) => ( item as { Type: string; } ).Type === "snapshot" );

			expect( snapshots ).toHaveLength( 16 );
			expect( snapshots[0] ).toMatchObject( { Epoch: 1, Step: 1, Copied: copied,
				Format: "render-poses", Basis: "blender", BodyCount: 1 } );
			expect( Array.from( new Float64Array( ( snapshots[0] as { Buffer: ArrayBuffer; } ).Buffer ).subarray( 0, 10 ) ) )
				.toEqual( [2, 42, 7, 1, -3, 2, 0, 0, 0, 1] );
			expect( steps( port ) ).toHaveLength( 25 );
			expect( steps( port )[0] ).toMatchObject( { renderVersion: 7 } );
			World.instances[0]!.CreateWorld( {} );
			expect( render.sent.at( -1 ) ).toEqual( { Type: "reset", Epoch: 2 } );
			advance( 10 );
			expect( steps( port ).at( -1 ) ).toMatchObject( { epoch: 2 } );
			World.instances[0]!.stepError = new Error( "stopped" );
			SilenceConsole();
			advance( 10 );
			expect( render.sent.at( -1 ) ).toEqual( { Type: "failed" } );
			fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
		}
	} );

	it( "publishes applied SDF state with Step without transferring its arrays", async () => {
		const port = await Start( () => Promise.resolve( {} ) );

		init( port );
		await flush();
		const sample = { Epoch: 5, Version: 9,
			Ids: new Uint32Array( [ 17 ] ), Data: new Float32Array( 20 ) };

		World.instances[0]!.sdfState = sample;
		const send = vi.spyOn( port, "postMessage" );

		advance( 10 );
		expect( steps( port ).at( -1 ) ).toMatchObject( { sdfState: sample } );
		const transfer = ( send.mock.calls.at( -1 ) as unknown as
			[ unknown, Transferable[] ] )[1];

		expect( transfer ).not.toContain( sample.Ids.buffer );
		expect( transfer ).not.toContain( sample.Data.buffer );
		World.instances[0]!.sdfState = null;
		advance( 10 );
		expect( steps( port ).at( -1 ) ).toMatchObject( { sdfState: null } );
	} );

	it( "reports a loader failure to the direct snapshot receiver too", async () => {
		SilenceConsole();
		const port = await Start( () => Promise.reject( new Error( "missing" ) ) );
		const render = new FakePort();

		fakeSelf.Send( { type: EPhysicsMsg.Init, gameLogicPort: port, renderPort: render,
			settings: { gravity: [0, -20, 0] }, fixedTimestepMs: 10 } );
		await flush();
		expect( render.sent ).toEqual( [{ Type: "failed" }] );
	} );

	it( "on the desktop's native library when the host gives one, not the WebAssembly one", async () => {
		const wasm = vi.fn( () => new Promise( () => undefined ) );
		const native = { native: true };

		vi.stubGlobal( "__cseNativePhysics", () => Promise.resolve( native ) );
		const port = await Start( wasm );

		init( port );
		await flush();
		expect( wasm ).not.toHaveBeenCalled();
		expect( World.instances[0]!.bridge ).toBe( native );
		advance( 10 );
		expect( steps( port )[0] ).toMatchObject( { epoch: 1 } );
	} );

	it(
		"queues commands until the runtime has loaded, then creates the world, "
			+ "says Ready, replays the queue and starts stepping",
		async () => {
			let finishLoading!: ( bridge: unknown ) => void;
			const port = await Start(
				() => new Promise( ( resolve ) => ( finishLoading = resolve ) ),
			);
			init( port );
			port.Receive( { commands: ["early"] } );
			expect( World.instances ).toHaveLength( 0 );

			finishLoading( { bridge: true } );
			await flush();
			const world = World.instances[0]!;
			expect( world.created ).toEqual( { gravity: [0, -20, 0] } );
			expect( port.sent[0] ).toEqual( { state: EPhysState.Ready } );
			expect( world.applied ).toEqual( [["early"]] );

			port.Receive( { commands: ["later"] } );
			expect( world.applied ).toEqual( [["early"], ["later"]] );
			// the snapshot buffers the game logic read come back for reuse
			const back = new ArrayBuffer( 8 );

			port.Receive( { commands: [], buffers: [ back ] } );
			expect( world.returned ).toEqual( [ back ] );
			// and the answer buffers read
			const answers = new ArrayBuffer( 8 );

			port.Receive( { commands: [], answers: [ answers ] } );
			expect( world.answersBack ).toEqual( [ answers ] );

			// a transferred command buffer goes back with the next answers,
			// or else the next step
			const first = new Float64Array( 2 );
			const second = new Float64Array( 2 );

			port.Receive( { commands: first, recycle: true } );
			port.Receive( { commands: "ask", recycle: false } );
			expect( port.sent.at( -2 ) ).toMatchObject( {
				state: EPhysState.QueryResult, buffers: [ first.buffer ],
			} );
			port.Receive( { commands: second, recycle: true } );

			advance( 10 );
			advance( 10 );
			expect( steps( port ).length ).toBeGreaterThanOrEqual( 2 );
			const withOverlaps = ( port.sent as {
				overlaps?: Int32Array | null;
			}[] ).find( ( m ) => m.overlaps );
			expect( withOverlaps ).toBeDefined();
			expect( steps( port )[0] ).toMatchObject(
				{ buffers: [ second.buffer ] },
			);
			expect( steps( port )[1] ).toMatchObject( { buffers: null } );
			// the perf probe: each step's time and body count
			const taken = ( globalThis as unknown as {
				__csePerf: { Thread: string; Take(): Record<string, number[]>; };
			} ).__csePerf;
			expect( taken.Thread ).toBe( "Physics" );
			const samples = taken.Take();
			expect( samples["physics"]!.length ).toBe( steps( port ).length );
			expect( samples["bodies"]!.length ).toBe( steps( port ).length );
			// and the parts of each step (the bridge's timings)
			expect( samples["phase.collisions"]!.length )
				.toBe( steps( port ).length );
			expect( samples["phase.collisions"]![0] ).toBe( 3 );
			expect( samples["phase.after"]![0] ).toBe( 0 );
		},
	);

	it(
		"catches up at most 4 steps a tick; a stall past 250 ms is let go "
			+ "(and counted), a smaller backlog is caught up by the next ticks",
		async () => {
			const port = await Start( () => Promise.resolve( {} ) );
			init( port );
			await flush();
			const taken = (): Record<string, number[]> => ( globalThis as unknown as {
				__csePerf: { Take(): Record<string, number[]>; };
			} ).__csePerf.Take();
			taken();
			const before = steps( port ).length;

			clock += 1000;                // the tab was frozen for a second
			vi.advanceTimersByTime( 5 );    // one tick
			expect( steps( port ).length - before ).toBe( 4 );
			expect( taken()["droppedMs"]!.length ).toBe( 1 );

			const after = steps( port ).length;
			// no time passed on the clock: the backlog is gone, nothing to do
			vi.advanceTimersByTime( 5 );
			expect( steps( port ).length ).toBe( after );

			// six steps behind: four now, the other two at the next tick
			clock += 6 * 10; // (the test runs 10 ms steps)
			vi.advanceTimersByTime( 5 );
			expect( steps( port ).length - after ).toBe( 4 );
			vi.advanceTimersByTime( 5 );
			expect( steps( port ).length - after ).toBe( 6 );
			const samples = taken();
			expect( samples["droppedMs"] ).toBeUndefined();
			expect( samples["simulatedMs"]!.reduce( ( a, b ) => a + b, 0 ) )
				.toBeCloseTo( 6 * 10 );
		},
	);

	it(
		"set-running pauses and resumes the loop (and is harmless before the "
			+ "world exists)",
		async () => {
			let finishLoading!: ( bridge: unknown ) => void;
			const port = await Start(
				() => new Promise( ( resolve ) => ( finishLoading = resolve ) ),
			);
			init( port );
			// no world yet: ticks do nothing
			fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: true } );
			advance( 50 );
			expect( steps( port ) ).toHaveLength( 0 );

			finishLoading( {} );
			await flush();
			fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
			advance( 100 );
			expect( steps( port ) ).toHaveLength( 0 );

			fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: true } );
			advance( 30 );
			expect( steps( port ).length ).toBeGreaterThan( 0 );
		},
	);

	it( "keeps a stop requested while physics is loading until resumed", async () => {
		let finishLoading!: ( bridge: unknown ) => void;
		const port = await Start( () => new Promise( ( resolve ) => {
			finishLoading = resolve;
		} ) );
		init( port );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false, pauseToken: 7 } );
		expect( port.sent.at( -1 ) ).toEqual( { state: EPhysState.Paused, token: 7 } );
		finishLoading( {} );
		await flush();
		expect( ( port.sent as { state: EPhysState; }[] ).some( ( message ) => message.state === EPhysState.Ready ) ).toBe( true );
		advance( 100 );
		expect( steps( port ) ).toHaveLength( 0 );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: true } );
		advance( 30 );
		expect( steps( port ).length ).toBeGreaterThan( 0 );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
	} );

	it( "ignores unrelated messages while the physics bridge is loading", async () => {
		let finishLoading!: ( bridge: unknown ) => void;
		const port = await Start( () => new Promise( ( resolve ) => {
			finishLoading = resolve;
		} ) );

		init( port );
		fakeSelf.Send( { Op: "diagnostics" } );
		finishLoading( {} );
		await flush();
		advance( 30 );
		expect( steps( port ).length ).toBeGreaterThan( 0 );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
	} );

	it( "acknowledges a stop after earlier steps and emits no later steps", async () => {
		const port = await Start( () => Promise.resolve( {} ) );
		init( port );
		await flush();
		advance( 30 );
		const before = steps( port ).length;

		expect( before ).toBeGreaterThan( 0 );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false, pauseToken: 42 } );
		expect( port.sent.at( -1 ) ).toEqual( { state: EPhysState.Paused, token: 42 } );
		advance( 100 );
		expect( steps( port ) ).toHaveLength( before );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: true } );
		advance( 20 );
		expect( steps( port ).length ).toBeGreaterThan( before );
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
	} );

	it( "a step that throws is logged and stops the simulation", async () => {
		const log = SilenceConsole();
		const port = await Start( () => Promise.resolve( {} ) );
		init( port );
		await flush();
		World.instances[0]!.stepError = new Error( "bad contact" );
		advance( 20 );
		advance( 50 );
		expect( steps( port ) ).toHaveLength( 0 );
		expect( String( log.error.mock.calls[0]![0] ) )
			.toContain( "step failed - stopping the simulation" );
	} );

	it(
		"when the runtime cannot load: Failed (with the reason) is reported "
			+ "once, and later commands are dropped",
		async () => {
			const log = SilenceConsole();
			const port = await Start(
				() => Promise.reject( new Error( "404 dotnet.js" ) ),
			);
			init( port );
			port.Receive( { commands: ["queued"] } );
			await flush();

			expect( port.sent )
				.toEqual(
					[{ state: EPhysState.Failed, message: "404 dotnet.js" }],
				);
			expect( log.error ).toHaveBeenCalled();
			port.Receive( { commands: ["after"] } );
			advance( 100 );
			expect( port.sent ).toHaveLength( 1 );
			expect( World.instances ).toHaveLength( 0 );
		},
	);

	it( "a non-Error rejection is reported by its text", async () => {
		SilenceConsole();
		const port = await Start( () => Promise.reject( "no wasm" ) );
		init( port );
		await flush();
		expect( port.sent )
			.toEqual( [{ state: EPhysState.Failed, message: "no wasm" }] );
	} );

	it( "complains after 15 s if the runtime is still loading", async () => {
		const log = SilenceConsole();
		const port = await Start( () => new Promise( () => undefined ) );
		init( port );
		vi.advanceTimersByTime( 15_000 );
		expect( String( log.error.mock.calls[0]![0] ) )
			.toContain( "still not loaded after 15 s" );
	} );

	it( "does not complain when the runtime loaded in time", async () => {
		const log = SilenceConsole();
		const port = await Start( () => Promise.resolve( {} ) );
		init( port );
		await flush();
		fakeSelf.Send( { type: EPhysicsMsg.SetRunning, running: false } );
		vi.advanceTimersByTime( 15_000 );
		expect(
			log.error.mock.calls.some(
				( c ) => String( c[0] ).includes( "15 s" ),
			),
		).toBe( false );
	} );
	it(
		"takes the SDF worker's chunks (queued until the world is up) and asks "
			+ "for them again when the world is recreated",
		async () => {
			let finishLoading!: ( bridge: unknown ) => void;
			const port = await Start(
				() => new Promise( ( resolve ) => ( finishLoading = resolve ) ),
			);
			const sdf = new FakePort();

			fakeSelf.Send( {
				type: EPhysicsMsg.Init,
				gameLogicPort: port,
				sdfPort: sdf,
				settings: { gravity: [0, -20, 0] },
				fixedTimestepMs: 10,
			} );
			sdf.Receive( { Type: "begin", Epoch: 1 } );
			sdf.Receive( { Type: "chunks", Epoch: 1 } );
			// queued: not taken yet
			expect( sdf.sent ).toEqual( [] );
			finishLoading( {} );
			await flush();

			const world = World.instances[0]!;

			// the first world asks too (the SDF worker has nothing yet); the
			// queued chunks are taken in, and the SDF worker told
			expect( sdf.sent ).toEqual( expect.arrayContaining( [
				{ Type: "reset" },
				{ Type: "taken", Epoch: 1 },
			] ) );
			expect( sdf.sent ).toHaveLength( 2 );
			expect( world.sdf ).toEqual( [
				{ Type: "begin", Epoch: 1 },
				{ Type: "chunks", Epoch: 1 },
			] );
			sdf.Receive( { Type: "chunks", Epoch: 1 } );
			expect( world.sdf ).toHaveLength( 3 );
			expect( sdf.sent.at( -1 ) ).toEqual( { Type: "taken", Epoch: 1 } );
			// a new scene's begin needs no answer
			sdf.Receive( { Type: "begin", Epoch: 2 } );
			expect( sdf.sent ).toHaveLength( 3 );
		},
	);

	it(
		"swaps rebuilt SDF chunks in after the steps, in the time left before "
			+ "the next one, and only then tells the SDF worker they are in",
		async () => {
			const port = await Start( () => Promise.resolve( {} ) );
			const sdf = new FakePort();

			fakeSelf.Send( {
				type: EPhysicsMsg.Init,
				gameLogicPort: port,
				sdfPort: sdf,
				settings: { gravity: [0, -20, 0] },
				fixedTimestepMs: 10,
			} );
			await flush();

			const world = World.instances[0]!;

			sdf.sent.length = 0;
			sdf.Receive( { Type: "chunks", Epoch: 1, Queued: true } );
			expect( sdf.sent ).toEqual( [] );
			// 4 ms on: no step, 6 ms before the next is due, 2 kept back
			clock += 4;
			vi.advanceTimersByTime( 5 );
			expect( world.deadlines ).toEqual( [ clock + 4 ] );
			expect( sdf.sent ).toEqual( [ { Type: "taken", Epoch: 1 } ] );
			// the next step nearly due: a millisecond all the same
			sdf.Receive( { Type: "chunks", Epoch: 1, Queued: true } );
			clock += 3.5;
			vi.advanceTimersByTime( 5 );
			expect( world.deadlines.at( -1 ) ).toBe( clock + 1 );
			// nothing waiting: no call
			advance( 10 );
			expect( world.deadlines ).toHaveLength( 2 );
		},
	);

	it(
		"drops the SDF worker's chunks when physics failed to load",
		async () => {
			SilenceConsole();
			const port = await Start( () => Promise.reject( new Error( "no" ) ) );
			const sdf = new FakePort();

			fakeSelf.Send( {
				type: EPhysicsMsg.Init,
				gameLogicPort: port,
				sdfPort: sdf,
				settings: { gravity: [0, -20, 0] },
				fixedTimestepMs: 10,
			} );
			sdf.Receive( { Type: "begin", Epoch: 1 } );
			await flush();
			sdf.Receive( { Type: "begin", Epoch: 2 } );
			expect( World.instances ).toHaveLength( 0 );
			// chunks are still "taken": the SDF worker never waits for them
			sdf.Receive( { Type: "chunks", Epoch: 2 } );
			expect( sdf.sent.at( -1 ) ).toEqual( { Type: "taken", Epoch: 2 } );
		},
	);
} );

describe( "RenderWorker", () => {
	it( "correlates requests, replies and selected state while tracing", async () => {
		const { scene } = await Start();
		const { Trace, ETraceKind } = await import( "../Source/Engine/Diagnostics/Trace" );
		const port = await Init();

		Trace.Start();
		scene.loop!();
		scene.loop!();
		scene.loop!(); // two unanswered requests: an observed admission wait
		port.Receive( { operation: ERendOpType.Frame, frameId: 1,
			entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		scene.loop!();
		const trace = Trace.Stop();
		const rows = [];

		for ( let at = 0; at < trace.Events.length; at += 4 ) {
			rows.push( [trace.Events[at], trace.Names[trace.Events[at + 1]!], trace.Events[at + 3]] );
		}
		expect( rows ).toContainEqual( [ETraceKind.Counter, "frame.request", 1] );
		expect( rows ).toContainEqual( [ETraceKind.Counter, "frame.request", 3] );
		expect( rows ).toContainEqual( [ETraceKind.Counter, "frame.received", 1] );
		expect( rows ).toContainEqual( [ETraceKind.Counter, "frame.selected", 1] );
		expect( rows.some( ( row ) => row[0] === ETraceKind.Wait && row[1] === "frame.responses" ) ).toBe( true );
	} );

	it( "replies to model collision requests with the original token", async () => {
		const { registry } = await Start();
		const port = await Init();
		const url = "https://game.test/Content/Model.gltf";
		const points = [0, 1, 2];

		registry.LoadModelCollisionPoints.mockResolvedValueOnce( points )
			.mockRejectedValueOnce( new Error( "Model unavailable" ) );
		for ( const token of [7, 12] ) {
			port.Receive( { operation: ERendOpType.LoadModelCollision, token, url } );
		}
		await vi.waitFor( () => {
			expect( port.sent ).toContainEqual( {
				type: ERenderMsg.ModelCollision, token: 7, result: { points },
			} );
			expect( port.sent ).toContainEqual( {
				type: ERenderMsg.ModelCollision, token: 12,
				result: { error: expect.stringContaining( "Model unavailable" ) },
			} );
		} );
		expect( registry.LoadModelCollisionPoints.mock.calls ).toEqual( [[url], [url]] );
	} );

	/** The render worker on a CSRender part that hands out these fakes. */
	async function Start() {
		const scene = {
			Csr: { csr: true },
			Resize: vi.fn(), SetClearColor: vi.fn(), PoseCamera: vi.fn(),
			Perf: { Take: () => ( { frame: [1] } ), Add: vi.fn() },
			GpuInfo: { renderer: "CSRender (WebGL2)" } as Record<string, unknown>,
			Uncap: vi.fn(), Wake: vi.fn(), SetFrameLimit: vi.fn(), MeasureGpu: vi.fn(),
			Post: vi.fn( ( task: () => void ) => task() ),
			SetLoading: vi.fn(),
			Compile: vi.fn( async () => undefined ),
			Warm: vi.fn( async (): Promise<void> => undefined ),
			Resources: { "Gpu.textures": 2 },
			loop: null as ( () => void ) | null,
			afterRender: null as ( () => void ) | null,
			service: null as ( () => void ) | null,
			loopResults: [] as boolean[],
			RunRenderLoop( callback: () => boolean, afterRender?: () => void, service?: () => void ) {
				this.afterRender = afterRender ?? null;
				this.service = service ?? null;
				this.loop = () => {
					this.loopResults.push( callback() );
				};
			},
		};
		const registry = {
			BindPhysicsPoses: vi.fn(),
			ApplyPhysicsPoses: vi.fn(),
			Spawn: vi.fn(),
			Remove: vi.fn(),
			SetVisible: vi.fn(),
			SetColor: vi.fn(),
			Clear: vi.fn(),
			ApplyTransformBatch: vi.fn(),
			LoadModelCollisionPoints: vi.fn(),
			OnGltfLoaded: undefined as ( ( id: number ) => void ) | undefined,
			Dispatch: undefined as ( ( run: () => void ) => void ) | undefined,
		};
		const created: unknown[] = [];
		const create = vi.fn( async ( message: unknown ) => {
			created.push( message );
			return { Scene: scene, Registry: registry };
		} );

		vi.doMock( "virtual:cse/part/CsRender", () => ( { Part: { Create: create } } ) );
		await import( "../Source/Workers/RenderWorker" );
		return { scene, registry, created, create };
	}

	/** Starts the renderer with these switches; resolves once it says it's ready. */
	async function Init( fields: Record<string, unknown> = {} ): Promise<FakePort> {
		const gameLogicPort = ( fields["gameLogicPort"] as FakePort | undefined ) ?? new FakePort();

		fakeSelf.Send( { type: ERenderMsg.Init, canvas: {}, devMode: false, width: 1, height: 1, devicePixelRatio: 1, ...fields, gameLogicPort } );
		await vi.waitFor( () => expect( gameLogicPort.sent ).toContainEqual( { type: ERenderMsg.Ready } ) );
		return gameLogicPort;
	}

	it( "passes loading state to the renderer and resumes normal frames", async () => {
		const { scene } = await Start();
		const port = await Init();
		port.Receive( { operation: ERendOpType.Frame, frameId: 1,
			entityCount: 0, buffer: new ArrayBuffer( 0 ), loading: true } );
		expect( scene.SetLoading ).toHaveBeenLastCalledWith( true );
		port.Receive( { operation: ERendOpType.Frame, frameId: 2,
			entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		expect( scene.SetLoading ).toHaveBeenLastCalledWith( false );
	} );

	it( "samples after logic deltas, before lease release, including zero-delta fallback frames", async () => {
		const { scene, registry } = await Start();
		const physics = new FakePort();
		const port = await Init( { physicsPort: physics } );
		const out = new Float64Array( 7 );

		physics.Receive( { Type: "reset", Epoch: 3 } );
		for ( const step of [70, 71] ) {
			physics.Receive( { Type: "snapshot", Id: step, Epoch: 3, Step: step,
				Format: "render-poses", BodyCount: 1,
				Buffer: new Float64Array( [0, 42, 7, step === 70 ? 1 : 3, 0, 0, 0, 0, 0, 1] ).buffer,
				Copied: false } );
		}
		registry.ApplyPhysicsPoses.mockImplementation( ( snapshots, frameId, epoch, logical, raw ) => {
			expect( snapshots.Read( frameId, 0 ) ).not.toBeNull();
			expect( [epoch, logical, raw] ).toEqual( [3, 2.5, 70.5] );
			expect( snapshots.WritePose( frameId, epoch, raw, 0, 42, 7, 70, out, 0 ) ).toBe( true );
		} );
		scene.loop!();
		port.Receive( { operation: ERendOpType.Frame, frameId: 1, renderStep: 2.5,
			physicsEpoch: 3, physicsRenderStep: 70.5, entityCount: 1,
			buffer: new Float64Array( [0, -2, 0, 0, 0, 0, 0, 1, 0] ).buffer,
			physicsBindings: { buffer: new Float64Array( [0, 42, 7, 3, 70, 2, 1] ).buffer, count: 1 } } );
		expect( out[0] ).toBe( 2 );
		expect( registry.BindPhysicsPoses.mock.invocationCallOrder[0] ).toBeLessThan( registry.ApplyTransformBatch.mock.invocationCallOrder[0]! );
		expect( registry.ApplyTransformBatch.mock.invocationCallOrder[0] ).toBeLessThan( registry.ApplyPhysicsPoses.mock.invocationCallOrder[0]! );
		const snapshots = registry.ApplyPhysicsPoses.mock.calls[0]![0];

		expect( snapshots.Read( 1, 0 ) ).toBeNull();
		registry.ApplyPhysicsPoses.mockReset();
		scene.loop!();
		port.Receive( { operation: ERendOpType.Frame, frameId: 2, renderStep: 3,
			entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		expect( registry.ApplyPhysicsPoses ).toHaveBeenCalledWith( snapshots, 2, 0, 3, NaN );
		expect( snapshots.Read( 2, 0 ) ).toBeNull();
	} );

	it( "reads binding deltas before poses and returns their buffer separately", async () => {
		const { scene, registry } = await Start();
		const port = await Init();
		const bindings = new Float64Array( [0, 42, 7, 3, 70, 2, 1] );
		const poses = new Float64Array( [0, 1, 2, 3, 0, 0, 0, 1, 0] );

		scene.loop!();
		port.Receive( { operation: ERendOpType.Frame, frameId: 1, renderStep: 2,
			entityCount: 1, buffer: poses.buffer, physicsBindings: { buffer: bindings.buffer, count: 1 } } );
		expect( registry.BindPhysicsPoses ).toHaveBeenCalledWith( bindings, 1 );
		expect( registry.BindPhysicsPoses.mock.invocationCallOrder[0] ).toBeLessThan( registry.ApplyTransformBatch.mock.invocationCallOrder[0]! );
		port.Receive( { operation: ERendOpType.ClearScene } );
		scene.loop!();
		const request = port.sent.at( -1 ) as { buffers: ArrayBuffer[]; physicsBindingBuffers: ArrayBuffer[]; };

		expect( request.buffers ).toEqual( [poses.buffer] );
		expect( request.physicsBindingBuffers ).toEqual( [bindings.buffer] );
	} );

	it( "leases direct snapshots until frame replies, and cancels leases with the scene", async () => {
		const { scene, registry } = await Start();
		const physics = new FakePort();
		const diagnostics = new MessageChannel();
		const reports: { Gauges: Record<string, number>; }[] = [];

		fakeSelf.Send( { type: "cse:diagnostics", port: diagnostics.port2 } );
		const port = await Init( { physicsPort: physics } );
		const probe = ( globalThis as unknown as { __csePerf: { Info(): Record<string, unknown>; }; } ).__csePerf;
		const snapshot = ( step: number ): void => physics.Receive( {
			Type: "snapshot", Id: step + 1, Epoch: 1, Step: step,
			BodyCount: 0, Buffer: new ArrayBuffer( 8 ), Copied: false,
		} );

		physics.Receive( { Type: "reset", Epoch: 1 } );
		for ( let step = 0; step < 4; step++ ) {
			snapshot( step );
		}
		scene.loop!(); scene.loop!();
		expect( port.sent.at( -1 ) ).toMatchObject( {
			frameId: 2, physicsEpoch: 1, physicsFirstStep: 0, physicsLastStep: 3,
		} );
		for ( let step = 4; step < 104; step++ ) {
			snapshot( step );
		}
		expect( probe.Info() ).toMatchObject( {
			"PhysicsSnapshots.received": 104, "PhysicsSnapshots.leases": 2,
			"PhysicsSnapshots.held": 8,
		} );
		port.Receive( { operation: ERendOpType.Frame, frameId: 1, renderStep: 1.5,
			physicsEpoch: 1, physicsRenderStep: 1.5,
			entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		expect( probe.Info()["PhysicsSnapshots.leases"] ).toBe( 1 );
		expect( probe.Info()["PhysicsSnapshots.coveredFrames"] ).toBe( 1 );
		diagnostics.port1.onmessage = ( event ) => reports.push( event.data );
		diagnostics.port1.postMessage( { Op: "memory" } );
		await vi.waitFor( () => expect( reports ).toHaveLength( 1 ) );
		expect( reports[0]!.Gauges["PhysicsSnapshots.leases"] ).toBe( 1 );
		diagnostics.port1.close();
		scene.loop!();
		expect( port.sent.at( -1 ) ).toMatchObject( {
			frameId: 3, physicsEpoch: 1, physicsFirstStep: 100, physicsLastStep: 103,
		} );
		port.Receive( { operation: ERendOpType.ClearScene } );
		expect( probe.Info() ).toMatchObject( {
			"PhysicsSnapshots.held": 0, "PhysicsSnapshots.bytes": 0,
			"PhysicsSnapshots.leases": 0,
		} );
		expect( registry.ApplyTransformBatch ).not.toHaveBeenCalled();
	} );

	it( "acknowledges shader sync only after the scene variants finish, including without SDF", async () => {
		const { scene } = await Start();
		let finish!: () => void;

		scene.Warm.mockImplementationOnce( () => new Promise<void>( ( resolve ) => {
			finish = resolve;
		} ) );
		const port = await Init();

		port.Receive( { operation: ERendOpType.Sync, token: 81, shaders: true } );
		await flush();
		expect( scene.Warm ).toHaveBeenCalledOnce();
		expect( port.sent ).not.toContainEqual( { type: ERenderMsg.SyncAck, token: 81 } );
		finish();
		await flush();
		expect( port.sent ).toContainEqual( { type: ERenderMsg.SyncAck, token: 81 } );
		scene.Warm.mockRejectedValueOnce( new Error( "temporary compile failure" ) );
		port.Receive( { operation: ERendOpType.Sync, token: 82, shaders: true } );
		await flush();
		expect( port.sent ).toContainEqual( { type: ERenderMsg.SyncAck, token: 82 } );
	} );

	it( "takes the console's frame limits and reports what the GPU holds", async () => {
		const { scene } = await Start();
		const page = new MessageChannel();
		const replies: unknown[] = [];

		fakeSelf.Send( { type: "cse:diagnostics", port: page.port2 } );
		await Init( { uncapped: true } );
		page.port1.onmessage = ( event ) => replies.push( event.data );
		for ( const [Name, Value] of [["r.VSync", "1"], ["t.MaxFPS", "120"], ["t.MaxFPS", "x"], ["r.VSync", "0"], ["stat.other", "1"], ["r.GpuTime", "1"], ["r.GpuTime", "0"]] ) {
			page.port1.postMessage( { Op: "set", Name, Value } );
		}
		page.port1.postMessage( { Op: "memory" } );
		await vi.waitFor( () => expect( replies ).toHaveLength( 1 ) );
		expect( scene.SetFrameLimit.mock.calls ).toEqual( [[true, 0], [true, 120], [true, 0], [false, 0]] );
		// r.GpuTime: the GPU's frame times, on and off
		expect( scene.MeasureGpu.mock.calls ).toEqual( [[true], [false]] );
		expect( replies[0] ).toMatchObject( { Op: "memory", Thread: "Render", Gauges: { "Gpu.textures": 2 } } );
		page.port1.close();
	} );

	it( "keeps the frame's exact timeline, including camera-only frames, and resets it with the scene", async () => {
		await Start();
		const page = new MessageChannel();
		const replies: { Gauges: Record<string, number>; }[] = [];

		fakeSelf.Send( { type: "cse:diagnostics", port: page.port2 } );
		const port = await Init();

		page.port1.onmessage = ( event ) => replies.push( event.data );
		const step = async (): Promise<number | undefined> => {
			replies.length = 0;
			page.port1.postMessage( { Op: "memory" } );
			await vi.waitFor( () => expect( replies ).toHaveLength( 1 ) );
			return replies[0]!.Gauges["Frame.renderStep"];
		};

		expect( await step() ).toBe( 0 );
		port.Receive( { operation: ERendOpType.Frame, frameId: 1, renderStep: 123.25, entityCount: 1, buffer: new ArrayBuffer( 8 * 8 ) } );
		expect( await step() ).toBe( 123.25 );
		// No changed entities: it still carries the camera's sampling time.
		port.Receive( { operation: ERendOpType.Frame, frameId: 2, renderStep: 123.5, entityCount: 0, buffer: new ArrayBuffer( 9 * 8 ) } );
		expect( await step() ).toBe( 123.5 );
		port.Receive( { operation: ERendOpType.Frame, frameId: 3, renderStep: 0, entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		expect( await step() ).toBe( 0 );
		port.Receive( { operation: ERendOpType.Frame, frameId: 4, renderStep: 130.5, entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		port.Receive( { operation: ERendOpType.ClearScene } );
		expect( await step() ).toBe( 0 );
		page.port1.close();
	} );

	it( "a resize before init is ignored; after init it reaches the scene; the inspector toggle is a no-op", async () => {
		const { scene } = await Start();

		fakeSelf.Send( { type: ERenderMsg.Resize, width: 1, height: 1, devicePixelRatio: 1 } );
		expect( scene.Resize ).not.toHaveBeenCalled();
		await Init( { width: 800, height: 600, devicePixelRatio: 2 } );
		fakeSelf.Send( { type: ERenderMsg.Resize, width: 640, height: 480, devicePixelRatio: 1 } );
		expect( scene.Resize ).toHaveBeenCalledWith( 640, 480, 1 );
		expect( () => fakeSelf.Send( { type: ERenderMsg.SetInspectorVisible, visible: true } ) ).not.toThrow();
		// the perf harness reads the render thread's samples and GPU here
		const probe = ( globalThis as unknown as {
			__csePerf: { Thread: string; Take(): unknown; Info(): unknown; };
		} ).__csePerf;

		expect( [ probe.Thread, probe.Take(), probe.Info() ] )
			.toEqual( [ "Render", { frame: [ 1 ] }, { renderer: "CSRender (WebGL2)" } ] );
	} );

	it( "on init: CSRender made with the page's switches, says ready, asks GameLogic for frames - at most two at a time", async () => {
		const { scene, created } = await Start();
		const port = await Init( { canvas: { id: "c" }, width: 800, height: 600, devicePixelRatio: 2, antialias: "msaa" } );

		expect( created[0] ).toMatchObject( { canvas: { id: "c" }, width: 800, height: 600, devicePixelRatio: 2, antialias: "msaa" } );
		expect( scene.Uncap ).not.toHaveBeenCalled();
		scene.loop!();
		scene.loop!();
		// a third display frame while two requests are still out: no new request
		scene.loop!();
		const requests = ( port.sent as { type: ERenderMsg; frameId?: number; }[] ).filter( ( m ) => m.type === ERenderMsg.FrameRequest );

		expect( requests.map( ( r ) => r.frameId ) ).toEqual( [ 1, 2 ] );
	} );

	it( "with uncapped (the page's ?uncapped) it leaves the display clock", async () => {
		const { scene } = await Start();

		await Init( { uncapped: true } );
		expect( scene.Uncap ).toHaveBeenCalledWith();
	} );

	it( "uncapped keeps a single unanswered game frame", async () => {
		const { scene } = await Start();
		const port = await Init( { uncapped: true } );
		const ids = (): Array<number | undefined> => ( port.sent as Array<{ type: ERenderMsg; frameId?: number; }> )
			.filter( ( message ) => message.type === ERenderMsg.FrameRequest )
			.map( ( message ) => message.frameId );

		scene.GpuInfo = { uncappedPacing: "uncapped" };
		scene.loop!();
		scene.loop!();
		expect( ids() ).toEqual( [1] );
		port.Receive( { operation: ERendOpType.Frame, frameId: 1, entityCount: 0, buffer: new ArrayBuffer( 0 ) } );
		scene.loop!();
		expect( ids() ).toEqual( [1, 2] );
	} );


	it.each( ["blender", "legacy"] as const )( "applies a %s frame on the next display frame, then asks for another", async basis => {
		const { scene, registry } = await Start();
		const port = await Init();

		scene.loop!();
		scene.loop!();
		// a pose, then the camera: [has camera, pose, fov]
		const q = Math.SQRT1_2;
		const buffer = ( basis === "blender"
			? Float64Array.of( 5, 1, -3, 2, 0, 0, q, q, 1, 4, -6, 5, 0, 0, q, q, 0.8 )
			: Float64Array.of( 5, 1, 2, 3, 0, q, 0, q, 1, 4, 5, 6, 0, q, 0, q, 0.8 ) ).buffer;

		port.Receive( { operation: ERendOpType.Frame, frameId: 1, buffer, entityCount: 1, ...( basis === "blender" ? { basis } : {} ) } );
		scene.loop!();
		const poses = registry.ApplyTransformBatch.mock.calls[0]![0] as Float64Array;
		expect( Array.from( poses.slice( 0, 8 ) ) ).toEqual( [5, 1, -3, 2, 0, 0, q, q] );
		expect( scene.PoseCamera ).toHaveBeenCalledWith( { transform: [4, -6, 5, 0, 0, q, q], fov: 0.8 } );
		expect( ( port.sent as { type: ERenderMsg; }[] ).filter( ( m ) => m.type === ERenderMsg.FrameRequest ) ).toHaveLength( 3 );
		// no camera in this scene
		const without = Float64Array.of( 5, 1, 2, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0 ).buffer;

		port.Receive( { operation: ERendOpType.Frame, frameId: 2, buffer: without, entityCount: 1,
			physicsEpoch: 1, physicsRenderStep: 0.5 } );
		scene.loop!();
		expect( registry.ApplyTransformBatch ).toHaveBeenCalledTimes( 2 );
		expect( scene.PoseCamera ).toHaveBeenCalledTimes( 1 );
		// the loop learns when a frame brings a new game state (fps counts those)
		expect( scene.loopResults ).toEqual( [ false, false, true, true ] );
	} );

	it( "forwards scene edits to the registry and the scene, and answers sync markers", async () => {
		const { scene, registry } = await Start();
		const port = await Init();

		port.Receive( { operation: ERendOpType.SpawnEntity, entityId: 1, mesh: { shape: 0 }, transform: [1, -3, 2, 0, 0, 0, 1], basis: "blender", color: [ 1, 0, 0 ] } );
		const q = Math.SQRT1_2;
		port.Receive( { operation: ERendOpType.SpawnEntity, entityId: 2, mesh: { shape: 0 }, transform: [4, 5, 6, 0, q, 0, q] } );
		port.Receive( { operation: ERendOpType.SetVisible, entityId: 1, visible: false } );
		port.Receive( { operation: ERendOpType.SetColor, entityId: 1, color: [ 0, 1, 0 ] } );
		port.Receive( { operation: ERendOpType.RemoveEntity, entityId: 1 } );
		port.Receive( { operation: ERendOpType.SetEnvironment, clearColor: [ 0.1, 0.2, 0.3 ] } );
		port.Receive( { operation: ERendOpType.Sync, token: 9 } );
		expect( registry.Spawn ).toHaveBeenCalledWith( 1, { shape: 0 }, [1, -3, 2, 0, 0, 0, 1], [ 1, 0, 0 ], undefined );
		expect( registry.Spawn ).toHaveBeenCalledWith( 2, { shape: 0 }, [4, -6, 5, 0, 0, q, q], undefined, undefined );
		expect( registry.SetVisible ).toHaveBeenCalledWith( 1, false );
		expect( registry.SetColor ).toHaveBeenCalledWith( 1, [ 0, 1, 0 ] );
		expect( registry.Remove ).toHaveBeenCalledWith( 1 );
		expect( scene.SetClearColor ).toHaveBeenCalledWith( 0.1, 0.2, 0.3 );
		expect( port.sent ).toContainEqual( { type: ERenderMsg.SyncAck, token: 9 } );
	} );

	it( "a frame's poses go in as it comes (a newer one has only what changed again), its buffer goes back with the next request; clearing the scene drops what was not shown; a glTF arrival is reported", async () => {
		const { scene, registry } = await Start();
		const port = await Init();
		const first = Float64Array.of( 1, 0, 0, 0, 0, 0, 0, 1 ).buffer;
		const second = Float64Array.of( 2, 0, 0, 0, 0, 0, 0, 1 ).buffer;
		// nothing moved, the camera only
		const still = new Float64Array( 9 ).buffer;

		port.Receive( { operation: ERendOpType.Frame, frameId: 1, buffer: first, entityCount: 1 } );
		port.Receive( { operation: ERendOpType.Frame, frameId: 2, buffer: second, entityCount: 1 } );
		// both applied, neither lost to the other
		expect( registry.ApplyTransformBatch ).toHaveBeenCalledWith( new Float64Array( first ), 1 );
		expect( registry.ApplyTransformBatch ).toHaveBeenCalledWith( new Float64Array( second ), 1 );
		port.Receive( { operation: ERendOpType.Frame, frameId: 3, buffer: still, entityCount: 0 } );
		expect( registry.ApplyTransformBatch ).toHaveBeenCalledTimes( 2 );
		port.sent.length = 0;
		scene.loop!();
		expect( scene.loopResults.at( -1 ) ).toBe( true );
		expect( port.sent ).toEqual( [ expect.objectContaining( { type: ERenderMsg.FrameRequest, buffers: [ first, second, still ] } ) ] );
		// an empty frame: nothing applied, nothing to give back
		port.Receive( { operation: ERendOpType.Frame, frameId: 4, buffer: new ArrayBuffer( 0 ), entityCount: 0,
			physicsEpoch: 1 } );
		expect( registry.ApplyTransformBatch ).toHaveBeenCalledTimes( 2 );
		port.Receive( { operation: ERendOpType.ClearScene } );
		scene.loop!();
		expect( scene.loopResults.at( -1 ) ).toBe( false );
		expect( registry.Clear ).toHaveBeenCalled();
		registry.OnGltfLoaded!( 42 );
		expect( port.sent ).toContainEqual( { type: ERenderMsg.AssetLoaded, entityId: 42 } );
	} );

	it( "says so when CSRender can't start", async () => {
		const { create } = await Start();
		const { Logger } = await import( "../Source/Logging/Logger" );
		const errors = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined );

		create.mockRejectedValueOnce( new Error( "no GPU" ) );
		fakeSelf.Send( { type: ERenderMsg.Init, canvas: {}, gameLogicPort: new FakePort(), devMode: false, width: 1, height: 1, devicePixelRatio: 1 } );
		await vi.waitFor( () => expect( errors ).toHaveBeenCalledWith( "[RenderWorker] the renderer did not start: no GPU" ) );
	} );

	it( "says so when the build has no renderer", async () => {
		vi.doMock( "virtual:cse/part/CsRender", () => ( { Part: null } ) );
		const { Logger } = await import( "../Source/Logging/Logger" );
		const errors = vi.spyOn( Logger, "LogError" ).mockImplementation( () => undefined );

		await import( "../Source/Workers/RenderWorker" );
		fakeSelf.Send( { type: ERenderMsg.Init, canvas: {}, gameLogicPort: new FakePort(), devMode: false, width: 1, height: 1, devicePixelRatio: 1 } );
		await vi.waitFor( () => expect( errors ).toHaveBeenCalledWith( "[RenderWorker] the renderer did not start: the build has no renderer (the CSRender module)" ) );
	} );

	it( "draws the SDF worker's chunks with the world's CSRender receiver, wakes the loop for them, takes the frames' dynamic edits", async () => {
		const handled: unknown[] = [];
		const options: unknown[] = [];
		const dynamic: Float32Array[] = [];
		const warm = vi.fn( async () => undefined );

		vi.doMock( "@cse/sdf/csr", () => ( {
			CsSdfRenderReceiver: class {
				public Ready = warm;

				public constructor( scene: unknown, given: unknown ) {
					options.push( scene, given );
				}

				public Handle( message: { changed: boolean; } ): boolean {
					handled.push( message );
					return message.changed;
				}

				public SetDynamic( packed: Float32Array ): boolean {
					dynamic.push( packed );
					return true;
				}
			},
		} ) );
		const { scene } = await Start();
		const sdfPort = new FakePort();
		const gameLogicPort = await Init( { sdfPort, shadows: false } );

		expect( options ).toEqual( [ { csr: true }, { Basis: "blender", Shadows: false, Occlusion: true, Compile: expect.any( Function ), OnImpact: expect.any( Function ) } ] );
		const impact = { Type: "impact", Epoch: 1, Token: 3 };

		( options[1] as { OnImpact: ( m: unknown ) => void; } )
			.OnImpact( impact );
		expect( sdfPort.sent ).toEqual( [ impact ] );
		sdfPort.Receive( { changed: false } );
		expect( scene.Post ).toHaveBeenCalledOnce();
		sdfPort.Receive( { changed: true } );
		expect( [ scene.Post.mock.calls.length, handled.length ] ).toEqual( [ 2, 2 ] );
		const chunks = { Type: "chunks", Epoch: 1, Built: [ { Key: "a" }, { Key: "b" } ], Removed: [ "old" ] };

		sdfPort.Receive( chunks );
		expect( handled.slice( -3 ) ).toEqual( [
			{ ...chunks, Built: [ chunks.Built[0] ], Removed: [] },
			{ ...chunks, Built: [ chunks.Built[1] ], Removed: [] },
			{ ...chunks, Built: [] },
		] );
		sdfPort.Receive( { ...chunks, Removed: [] } );
		expect( options[1] ).toHaveProperty( "Compile" );
		await ( options[1] as { Compile: () => Promise<void>; } ).Compile();
		expect( scene.Compile ).toHaveBeenCalled();
		// a frame's dynamic edits go to the SDF world at once
		const packed = new Float32Array( 16 );
		const frame = { operation: ERendOpType.Frame, frameId: 1, buffer: new ArrayBuffer( 0 ), entityCount: 0 };

		gameLogicPort.Receive( { ...frame, sdfDynamic: null } );
		expect( dynamic ).toEqual( [] );
		gameLogicPort.Receive( { ...frame, frameId: 2, sdfDynamic: packed } );
		expect( dynamic ).toEqual( [ packed ] );
		gameLogicPort.Receive( { operation: ERendOpType.Sync, token: 44, shaders: true } );
		await flush();
		expect( warm ).toHaveBeenCalledOnce();
		expect( gameLogicPort.sent ).toContainEqual( { type: ERenderMsg.SyncAck, token: 44 } );
		warm.mockRejectedValueOnce( new Error( "compiler unavailable" ) );
		gameLogicPort.Receive( { operation: ERendOpType.Sync, token: 45, shaders: true } );
		await flush();
		expect( gameLogicPort.sent ).toContainEqual( { type: ERenderMsg.SyncAck, token: 45 } );
		// the page says nothing of shadows: on; no occlusion, as it asks
		await Init( { sdfPort: new FakePort(), sdfOcclusion: false } );
		expect( options[3] ).toEqual( { Basis: "blender", Shadows: true, Occlusion: false, Compile: expect.any( Function ), OnImpact: expect.any( Function ) } );
	} );

	it( "draws no SDF world in a build without the Sdf module, even given a port", async () => {
		vi.doMock( "virtual:cse/part/SdfRender", () => ( { Part: null } ) );
		await Start();
		const sdfPort = new FakePort();

		await Init( { sdfPort } );
		expect( sdfPort.onmessage ).toBeNull();
	} );

	it( "ignores dynamic edits without an SDF worker", async () => {
		const { registry } = await Start();
		const gameLogicPort = await Init( { sdfOcclusion: false } );

		gameLogicPort.Receive( { operation: ERendOpType.Frame, frameId: 1, buffer: new ArrayBuffer( 0 ), entityCount: 0, sdfDynamic: new Float32Array( 16 ) } );
		expect( registry.ApplyTransformBatch ).not.toHaveBeenCalled();
	} );
} );

describe( "PhysicsWasmLoader", () => {
	let directory = "";
	beforeEach( () => {
		vi.useRealTimers();
		directory = mkdtempSync( join( tmpdir(), "dotnet-" ) );
	} );
	afterEach( () => rmSync( directory, { recursive: true, force: true } ) );

	/**
	 * A fake dotnet.js on disk: hands its resource loader to the test and
	 * exposes a bridge object.
	 */
	function FakeDotnet(): string {
		const file = join( directory, "dotnet.mjs" );
		writeFileSync( file, `
			export const dotnet = {
				withResourceLoader(loader) {
					globalThis.__resourceLoader = loader;
					return { create: async () => ({
						getConfig: () => ({ mainAssemblyName: "PhysicsBridge" }),
						getAssemblyExports: async (name) => ({ Physics: { Wasm: { PhysicsBridge: {
							assembly: () => name,
							QueryResultAddress: () => 16,
						} } } }),
						// the memory grows once: a new array of it
						localHeapViewF64: () => globalThis.__heap,
					}) };
				},
			};
		` );
		return file;
	}

	type Loader = ( type: string, name: string, uri: string ) => Promise<
		Response | undefined
	> | undefined;
	const loaderOf = (): Loader => ( globalThis as unknown as {
		__resourceLoader: Loader;
	} ).__resourceLoader;

	it(
		"boots the runtime from the given dotnet.js and returns the "
			+ "PhysicsBridge exports of the main assembly",
		async () => {
			const {
				CSPhysicsWasmLoader,
			} = await import( "../Source/Workers/Physics/PhysicsWasmLoader" );
			const heap = { __heap: Float64Array.from(
				{ length: 32 },
				( _, i ) => i,
			) };

			Object.assign( globalThis, heap );
			const bridge = await new CSPhysicsWasmLoader( FakeDotnet() ).Load();
			const named = bridge as unknown as { assembly(): string; };

			expect( named.assembly() ).toBe( "PhysicsBridge" );
			// the answer area: 12 doubles at byte 16, in place
			const query = bridge.QueryResult();

			expect( [...query] )
				.toEqual( Array.from( { length: 12 }, ( _, i ) => i + 2 ) );
			expect( bridge.QueryResult() ).toBe( query );
			( globalThis as unknown as { __heap: Float64Array; } ).__heap
				= new Float64Array( 64 ).fill( 5 );
			expect( bridge.QueryResult() ).not.toBe( query );
			expect( bridge.QueryResult()[0] ).toBe( 5 );
		},
	);

	it(
		"defaults to /physics-wasm/_framework/dotnet.js - where the build puts "
			+ "the runtime",
		async () => {
			const {
				CSPhysicsWasmLoader,
			} = await import( "../Source/Workers/Physics/PhysicsWasmLoader" );
			expect(
				( new CSPhysicsWasmLoader() as unknown as {
					_dotnetJsUrl: string;
				} )._dotnetJsUrl,
			).toBe( "/physics-wasm/_framework/dotnet.js" );
		},
	);

	it( "without WebAssembly SIMD it loads the fallback build (FastMath instead of SIMD), in dev and in a built site", async () => {
		const { CSPhysicsWasmLoader, SupportsWasmSimd } = await import( "../Source/Workers/Physics/PhysicsWasmLoader" );
		const url = () => ( new CSPhysicsWasmLoader() as unknown as { _dotnetJsUrl: string; } )._dotnetJsUrl;
		expect( SupportsWasmSimd() ).toBe( true ); // Node's V8 has it
		expect( SupportsWasmSimd( { validate: () => false } ) ).toBe( false );
		vi.stubGlobal( "WebAssembly", undefined ); // no WebAssembly at all
		expect( SupportsWasmSimd() ).toBe( false );
		vi.stubGlobal( "WebAssembly", { validate: () => false } );
		expect( url() ).toBe( "/physics-wasm-nosimd/_framework/dotnet.js" );
		vi.stubGlobal( "__DEV__", false );
		vi.stubGlobal( "self", { location: { href: "https://host/run/assets/PhysicsWorker-abc.js" } } );
		expect( url() ).toBe( "https://host/run/physics-wasm-nosimd/_framework/dotnet.js" );
	} );

	it( "in a built site, finds the runtime next to the worker's assets folder, so the site can live under any path", async () => {
		const { CSPhysicsWasmLoader } = await import( "../Source/Workers/Physics/PhysicsWasmLoader" );
		const url = () => ( new CSPhysicsWasmLoader() as unknown as { _dotnetJsUrl: string; } )._dotnetJsUrl;

		vi.stubGlobal( "__DEV__", false );
		vi.stubGlobal( "self", { location: { href: "https://host/games/run/assets/PhysicsWorker-abc.js" } } );
		expect( url() ).toBe( "https://host/games/run/physics-wasm/_framework/dotnet.js" );
		// not served from an assets folder: the root
		vi.stubGlobal( "self", { location: { href: "https://host/index.html" } } );
		expect( url() ).toBe( "/physics-wasm/_framework/dotnet.js" );
		// no location at all (a test or an odd host)
		vi.stubGlobal( "self", {} );
		expect( url() ).toBe( "/physics-wasm/_framework/dotnet.js" );
		vi.stubGlobal( "self", undefined );
		expect( url() ).toBe( "/physics-wasm/_framework/dotnet.js" );
		// a bundle that never defined __DEV__ counts as a build
		vi.stubGlobal( "__DEV__", undefined );
		vi.stubGlobal( "self", { location: { href: "https://host/assets/w.js" } } );
		expect( url() ).toBe( "https://host/physics-wasm/_framework/dotnet.js" );
	} );

	describe( "resource loader", () => {
		async function Loader(): Promise<Loader> {
			const {
				CSPhysicsWasmLoader,
			} = await import( "../Source/Workers/Physics/PhysicsWasmLoader" );
			await new CSPhysicsWasmLoader( FakeDotnet() ).Load();
			return loaderOf();
		}
		const wasm = new Uint8Array(
			[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
		);

		it( "leaves everything that is not .wasm to dotnet.js", async () => {
			const loader = await Loader();
			expect(
				loader( "assembly", "x.dll", "/physics-wasm/_framework/x.dll" ),
			).toBeUndefined();
		} );

		it(
			"fetches the .wasm.gz instead, unzips it, and serves it as "
				+ "application/wasm",
			async () => {
				const loader = await Loader();
				const fetchMock = vi.fn(
					() => Promise.resolve( new Response( gzipSync( wasm ) ) ),
				);
				vi.stubGlobal( "fetch", fetchMock );

				const response = ( await loader(
					"dotnetwasm",
					"dotnet.native.wasm",
					"/f/dotnet.native.wasm",
				) )!;
				expect( fetchMock )
					.toHaveBeenCalledWith( "/f/dotnet.native.wasm.gz" );
				expect( response.headers.get( "Content-Type" ) )
					.toBe( "application/wasm" );
				expect( response.headers.get( "Content-Length" ) ).toBe( "8" );
				expect( [...new Uint8Array( await response.arrayBuffer() )] )
					.toEqual( [...wasm] );
			},
		);

		it(
			"accepts bytes the server already decompressed (Content-Encoding: "
				+ "gzip)",
			async () => {
				const loader = await Loader();
				vi.stubGlobal(
					"fetch",
					vi.fn( () => Promise.resolve( new Response( wasm ) ) ),
				);
				const response = ( await loader(
					"dotnetwasm",
					"dotnet.native.wasm",
					"/f/dotnet.native.wasm",
				) )!;
				expect( [...new Uint8Array( await response.arrayBuffer() )] )
					.toEqual( [...wasm] );
			},
		);

		it( "explains a missing .wasm.gz", async () => {
			const loader = await Loader();
			vi.stubGlobal(
				"fetch",
				vi.fn(
					() => Promise.resolve(
						new Response(
							"nope",
							{ status: 404, statusText: "Not Found" },
						),
					),
				),
			);
			await expect(
				loader(
					"dotnetwasm",
					"dotnet.native.wasm",
					"/f/dotnet.native.wasm",
				),
			).rejects
				.toThrow(
					/Missing gzip asset: \/f\/dotnet\.native\.wasm\.gz \(404 Not Found\)/,
				);
		} );
	} );
} );

describe( "SdfWorker", () => {
	async function Start( remote = false ) {
		const hosts: Array<{
			ports: {
				ToGameLogic( m: unknown ): void;
				ToRender( m: unknown, t: unknown[] ): void;
				ToPhysics( m: unknown, t: unknown[] ): void;
			};
			options: { Spawn: unknown; Fetch( url: string ): Promise<ArrayBuffer>; };
			gameLogic: unknown[];
			physics: unknown[];
			render: unknown[];
		}> = [];

		vi.doMock( "@cse/sdf", () => ( {
			CreateMeshWorker: "spawn",
			CSSdfWorkerHost: class {
				public gameLogic: unknown[] = [];

				public physics: unknown[] = [];

				public render: unknown[] = [];

				public constructor( public ports: unknown, public options: unknown ) {
					hosts.push( this as never );
				}

				public HandleGameLogic( message: { fail?: boolean; } ): Promise<void> {
					this.gameLogic.push( message );
					return message.fail ? Promise.reject( new Error( "broken" ) ) : Promise.resolve();
				}

				public HandlePhysics( message: unknown ): void {
					this.physics.push( message );
				}

				public HandleRender( message: unknown ): void {
					this.render.push( message );
				}
			},
		} ) );
		await import( "../Source/Workers/SdfWorker" );

		const ports = {
			gameLogicPort: new FakePort(),
			renderPort: new FakePort(),
			physicsPort: new FakePort(),
		};

		// the console's diagnostics port first: not an Init, so no host from it
		fakeSelf.Send( { type: "cse:diagnostics", port: new MessageChannel().port2 } );
		expect( hosts ).toHaveLength( 0 );
		fakeSelf.Send( { type: ESdfMsg.Init, ...ports, baseUrl: "https://game.test/play/", physicsRemote: remote } );
		return { host: hosts[0]!, ...ports };
	}

	it( "physics in another process: its chunks copied, not transferred", async () => {
		const { host, physicsPort } = await Start( true );
		const transfers: unknown[] = [];
		const post = physicsPort.postMessage.bind( physicsPort );

		physicsPort.postMessage = ( message: unknown, transfer?: unknown ) => {
			transfers.push( transfer );
			post( message );
		};
		host.ports.ToPhysics( { Type: "chunks" }, [ new ArrayBuffer( 4 ) ] );
		expect( transfers ).toEqual( [ [] ] );
	} );

	it( "wires its ports to the host and the host's messages to its ports", async () => {
		const { host, gameLogicPort, renderPort, physicsPort } = await Start();

		expect( host.options.Spawn ).toBe( "spawn" );
		gameLogicPort.Receive( { Type: "tick" } );
		physicsPort.Receive( { Type: "reset" } );
		renderPort.Receive( { Type: "impact", Epoch: 1, Token: 3 } );
		expect( host.gameLogic ).toEqual( [ { Type: "tick" } ] );
		expect( host.physics ).toEqual( [ { Type: "reset" } ] );
		expect( host.render ).toEqual( [
			{ Type: "impact", Epoch: 1, Token: 3 },
		] );
		host.ports.ToGameLogic( { Type: "loaded" } );
		host.ports.ToRender( { Type: "begin" }, [] );
		host.ports.ToPhysics( { Type: "begin" }, [] );
		expect( gameLogicPort.sent ).toEqual( [ { Type: "loaded" } ] );
		expect( renderPort.sent ).toEqual( [ { Type: "begin" } ] );
		expect( physicsPort.sent ).toEqual( [ { Type: "begin" } ] );

		// a failure is logged, not thrown at the port
		const { Logger } = await import( "../Source/Logging/Logger" );
		const logged = vi.spyOn( Logger, "LogException" )
			.mockImplementation( () => undefined );

		gameLogicPort.Receive( { fail: true } );
		await flush();
		expect( logged ).toHaveBeenCalledWith( expect.any( Error ), "[SdfWorker]" );
	} );

	it( "fetches baked bases next to the game", async () => {
		const { host } = await Start();
		const fetch = vi.fn( async ( url: URL ) => (
			url.pathname.endsWith( "level.sdf" )
				? { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer( 3 ) }
				: { ok: false, status: 404 }
		) );

		vi.stubGlobal( "fetch", fetch );
		expect( ( await host.options.Fetch( "levels/level.sdf" ) ).byteLength ).toBe( 3 );
		expect( fetch.mock.calls[0]![0].href ).toBe( "https://game.test/play/levels/level.sdf" );
		await expect( host.options.Fetch( "missing.sdf" ) ).rejects.toThrow( "missing.sdf: HTTP 404" );
	} );
} );
