import { CSTask } from "@cse/task";
import { ContainerBuilder } from "@cse/di";
import { afterEach, expect, it, vi } from "vitest";
import { CSMapLoader } from "../Source/Engine/Scenes/CSMapLoader";
import { CompileMapDocument } from
	"../Source/Engine/Scenes/CompiledMapDocument";
import { IMapLoader } from "../Source/Engine/DI/Contracts";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import { EngineInstaller } from "../Source/Engine/DI/EngineInstaller";
import type { IEngineContext } from "../Source/Engine/Core/EngineContext";
import { SceneManager } from "../Source/Engine/Scenes/SceneManager";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { ParseMapSettings } from "../Source/Engine/Projects/MapSettings";
import { Component, ShowAs } from "../Source/Engine/Core/Component";
import { Ent } from "../Source/Engine/Core/EntityManifest";
import { CSGameLogicRuntime } from "../Source/Engine/Runtime/GameLogicRuntime";
import {
	EPhysState,
	ERenderMsg,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import { FakePort } from "./Harness";
import { ParseProject } from "../Source/Engine/Projects/ProjectDescriptor";
import { ReadProjectMaps, ReadResolvedProjectMaps } from "../BuildTools/ProjectMapAssets";
import { ProjectDataHooks } from "../BuildTools/ProjectDataAssets";
import { ReadProjectMapModels } from "../BuildTools/ProjectMapModels";
import type { FResolvedProject } from "../BuildTools/ProjectResolution";
import type { Connect } from "vite";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MapDocument = {
	version: 1 as const, id: "arena", name: "Arena", description: "",
	entities: [],
};
const Catalog = [{
	id: "arena", name: "Arena", description: "", url: "maps/arena.csemap",
}];
const BaseUrl = "https://game.example/game/";

afterEach( () => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
} );

it.each( ["Mesh Renderer", "Static Body", "Kinematic Body"] )(
	"emits the glTF and external resources referenced by %s",
	async ( type ) => {
		const root = mkdtempSync( join( tmpdir(), "cse-map-model-" ) );
		const model = "Content/Models/Fixture.gltf";

		try {
			mkdirSync( join( root, "Content/Models" ), { recursive: true } );
			writeFileSync( join( root, model ), JSON.stringify( {
				asset: { version: "2.0" },
				buffers: [{ uri: "mesh.bin", byteLength: 1 }],
			} ) );
			writeFileSync(
				join( root, "Content/Models/mesh.bin" ),
				Buffer.from( [23] ),
			);
			writeFileSync(
				join( root, "Content/Arena.csemap" ),
				JSON.stringify( {
					...MapDocument,
					entities: [{
						name: "Fixture",
						localEntityId: "fixture",
						components: [{
							type,
							props: type === "Mesh Renderer" ? { Model: model }
								: { CollisionShape: model },
						}],
					}],
				} ),
			);
			const project = {
				Directory: root,
				Project: { Data: [], Modules: [] },
			} as unknown as FResolvedProject;
			const emitFile = vi.fn();
			const hooks = ProjectDataHooks( project );
			const hook = hooks.generateBundle;

			if ( typeof hook !== "function" ) {
				throw new Error(
					"Expected a bundle hook",
				);
			}
			await hook.call( { emitFile } as never, {} as never, {}, false );
			expect( emitFile )
				.toHaveBeenCalledWith(
					expect.objectContaining( { fileName: model } ),
				);
			expect( emitFile ).toHaveBeenCalledWith( expect.objectContaining( {
				fileName: "Content/Models/mesh.bin",
				source: Buffer.from( [23] ),
			} ) );

			let middleware!: Connect.NextHandleFunction;
			const configure = hooks.configureServer;

			if ( typeof configure !== "function" ) {
				throw new Error( "Expected a server hook" );
			}
			configure.call(
				{} as never,
				{
					middlewares: {
						use: ( handler: Connect.NextHandleFunction ) => {
							middleware = handler;
						},
					},
				} as never,
			);
			const request = ( url?: string ) => {
				const response = { setHeader: vi.fn(), end: vi.fn() };
				const next = vi.fn();

				middleware(
					{ url } as Connect.IncomingMessage,
					response as never,
					next,
				);
				return { ...response, next };
			};
			const [map] = ReadProjectMaps( root, false );
			const authored = request( `/${ map!.asset.url }?refresh=1` );
			const resource = request( "/Content/Models/mesh.bin" );

			expect( authored.setHeader )
				.toHaveBeenCalledWith( "Content-Type", "application/json" );
			expect( JSON.parse( authored.end.mock.calls[0]![0] ).id )
				.toBe( "arena" );
			expect( resource.setHeader )
				.toHaveBeenCalledWith( "X-Content-Type-Options", "nosniff" );
			expect( resource.end ).toHaveBeenCalledWith( Buffer.from( [23] ) );
			for ( const url of [
				undefined,
				"/maps/missing.csemap",
				"/Content/Missing.gltf",
			] ) {
				expect( request( url ).next ).toHaveBeenCalledExactlyOnceWith();
			}

			writeFileSync( join( root, model ), "{" );
			expect( request( `/${ model }` ).next )
				.toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining(
						{ message: expect.stringContaining( "invalid" ) },
					),
				);
			writeFileSync( map!.file, "{" );
			expect( request( `/${ map!.asset.url }` ).next )
				.toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining(
						{
							message: expect.stringContaining(
								"Invalid project map",
							),
						},
					),
				);
		} finally {
			rmSync( root, { recursive: true, force: true } );
		}
	},
);

it( "discovers entity maps in Content and ignores geometry inputs", () => {
	const root = mkdtempSync( join( tmpdir(), "cse-map-catalog-" ) );

	try {
		expect( ReadProjectMaps( root, false ) ).toEqual( [] );
		const maps = join( root, "Content", "Maps" );

		mkdirSync( maps, { recursive: true } );
		writeFileSync(
			join( maps, "arena.csemap" ),
			JSON.stringify( MapDocument ),
		);
		writeFileSync( join( maps, "geometry.csemap" ), JSON.stringify( {
			version: 1, levelId: "arena", faces: [],
		} ) );
		const [authored] = ReadProjectMaps( root, false );
		const compiled = ReadProjectMaps( root, true );

		expect( authored )
			.toMatchObject( { asset: { id: "arena", name: "Arena" } } );
		expect( compiled ).toEqual( [{
			...authored,
			asset: { ...authored!.asset, url: authored!.asset.url + "bin" },
		}] );
		writeFileSync(
			join( maps, "copy.csemap" ),
			JSON.stringify( MapDocument ),
		);
		expect( () => ReadProjectMaps( root, true ) )
			.toThrow( "Duplicate map ID" );
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );

it(
	"rejects invalid and conflicting model assets when combining map catalogs",
	() => {
		const root = mkdtempSync( join( tmpdir(), "cse-map-model-merge-" ) );
		const path = "Content/Chair.gltf";
		const project = ( name: string, model: unknown ) => {
			const directory = join( root, name );

			mkdirSync( join( directory, "Content" ), { recursive: true } );
			writeFileSync(
				join( directory, "Content/Test.csemap" ),
				JSON.stringify( {
					...MapDocument, id: name,
					entities: [{
						name: "Chair", localEntityId: "chair",
						components: [
							{ type: "CMaterial", props: {} },
							{ type: "CMesh", props: { Model: model } },
						],
					}],
				} ),
			);
			return { directory, maps: ReadProjectMaps( directory, false ) };
		};

		try {
			const missing = project( "missing", "" );
			expect( ReadProjectMapModels( missing.maps ).size ).toBe( 0 );
			const invalid = project( "invalid", 7 );
			expect( () => ReadProjectMapModels( invalid.maps ) )
				.toThrow( "Invalid glTF model" );

			const damaged = project( "damaged", path );
			writeFileSync( join( damaged.directory, path ), "{" );
			expect( () => ReadProjectMapModels( damaged.maps ) )
				.toThrow( "That glTF file is invalid." );

			const directoryModel = project( "directory", path );
			mkdirSync( join( directoryModel.directory, path ) );
			expect( () => ReadProjectMapModels( directoryModel.maps ) )
				.toThrow( "Model asset must stay within Content" );

			const left = project( "left", path );
			const right = project( "right", path );

			for ( const { directory } of [left, right] ) {
				writeFileSync(
					join( directory, path ),
					JSON.stringify( { asset: { version: "2.0" } } ),
				);
			}
			expect( ReadProjectMapModels( [...left.maps, ...left.maps] ).size )
				.toBe( 1 );
			expect(
				() => ReadProjectMapModels( [...left.maps, ...right.maps] ),
			)
				.toThrow( "Conflicting map model asset" );
		} finally {
			rmSync( root, { recursive: true, force: true } );
		}
	},
);

it(
	"resolves map components through the registry before the scene spawns",
	() => {
		class CMarker extends Component {
			public Value = 0;
		}
		class COther extends Component {
		}
		const registry = new SceneRegistry();
		const [asset] = Catalog;

		registry.RegisterMap( asset! );
		const presentation = { Icon: "place", Subsystem: "gameplay" } as const;
		registry.RegisterMapComponent( "Marker", CMarker, presentation );
		registry.RegisterMapComponent( "Marker", CMarker, presentation );
		expect(
			registry.GetMapComponentPresentation( "Marker" ),
		).toEqual( presentation );
		expect(
			registry.GetMapComponentPresentation( "Missing" ),
		).toBeUndefined();
		expect( () => registry.RegisterMapComponent( "Invalid", COther, {
			Icon: "not-an-icon", Subsystem: "gameplay",
		} ) ).toThrow( "Invalid map component presentation" );
		expect( () => registry.RegisterMapComponent( "MarkerAlias", CMarker, {
			Icon: "extension", Subsystem: "custom",
		} ) ).toThrow( "Map component presentation" );
		registry.Register( MapDocument );
		const legacy = { ...MapDocument, id: "legacy", name: "Legacy" };
		registry.Register( legacy );
		expect( registry.SceneInfos ).toEqual( [asset, legacy] );
		expect( registry.GetMap( "arena" ) ).toEqual( asset );
		expect( () => registry.RegisterMap( asset! ) ).toThrow(
			"Map \"arena\" is already registered",
		);
		expect( () => registry.RegisterMapComponent( "Marker", COther ) )
			.toThrow( "Map component \"Marker\" is already registered" );
		const MakeMap = ( type: string, props: Record<string, unknown> ) => ( {
			...MapDocument, entities: [{
				name: "Start", localEntityId: "start",
				components: [{ type, props }],
			}],
		} );

		expect( registry.ResolveMapManifest( MakeMap( "Marker", { Value: 3 } ) )
			.entities[0]?.components )
			.toEqual( [{ type: CMarker, props: { Value: 3 } }] );
		expect( () => registry.ResolveMapManifest( MakeMap( "Missing", {} ) ) )
			.toThrow( "Unknown map component" );
		expect(
			() => registry.ResolveMapManifest(
				MakeMap( "Marker", { Awake: false } ),
			),
		)
			.toThrow( "Invalid map property" );
		for ( const key of ["_value", "Entity"] ) {
			expect(
				() => registry.ResolveMapManifest(
					MakeMap( "Marker", { [key]: 0 } ),
				),
			).toThrow( "Invalid map property" );
		}
	},
);

it(
	"keeps the world intact when a registered map cannot be loaded",
	async () => {
		vi.stubGlobal( "Worker", class {
			public onmessage: Worker["onmessage"] = null;

			public terminate = vi.fn();

			public postMessage = vi.fn(
				( request: { id: number; url: string } ) => {
					const reply = {
						id: request.id,
						error: "Invalid authored map",
					};

					this.onmessage!.call(
						this as unknown as Worker,
						{ data: reply } as MessageEvent,
					);
				},
			);
		} );
		const ui = new FakePort();
		const ports = {
			render: new FakePort(), physics: new FakePort(),
			audio: new FakePort(),
			ui, assetBase: BaseUrl,
		};
		const registry = new SceneRegistry();
		const runtime = new CSGameLogicRuntime(
			ports as never, registry, undefined, undefined, undefined,
			undefined, null, [], Catalog,
		);
		const { World, Scenes } = runtime.Context;
		const existing = World.Spawn( Ent( "Existing entity", [] ) );

		expect( registry.SceneInfos ).toEqual( Catalog );
		expect( await Scenes.TryLoad( "arena" ) ).toBe( false );
		expect( World.Get( existing.Id ) ).toBe( existing );
		expect( Scenes.IsLoading ).toBe( false );
		expect( ui.sent ).toContainEqual( {
			type: EUiMsg.LoadFailed, sceneId: "arena",
			message: "Invalid authored map",
		} );
	},
);

it(
	"loads by display name or ID as a Task and releases the shared worker",
	async () => {
		const terminate = vi.fn();
		const postMessage = vi.fn();
		const worker: Pick<
			Worker,
		"onmessage" | "onerror" | "onmessageerror" | "postMessage" | "terminate"
		> = {
			onmessage: null, onerror: null, onmessageerror: null, postMessage,
			terminate,
		};
		const workerConstructor = vi.fn( class {
			public constructor() {
				return worker;
			}
		} );
		vi.stubGlobal( "Worker", workerConstructor );
		const ownedLoader = new CSMapLoader( Catalog, BaseUrl );
		const builder = new ContainerBuilder();
		const Scenes = new SceneManager( new SceneRegistry(), ownedLoader );

		builder.Install( new EngineInstaller(), { Scenes } as IEngineContext );
		const container = builder.Build();
		const loader = container.Resolve( IMapLoader );
		const callback = vi.fn();
		const first = loader.Load( "Arena", callback );
		const second = loader.Load( "arena" );

		expect( first ).toBeInstanceOf( CSTask );
		expect( workerConstructor ).toHaveBeenCalledTimes( 1 );
		expect( postMessage ).toHaveBeenCalledTimes( 2 );
		const [request1, request2] = postMessage.mock.calls.map(
			( [request] ) => request,
		);

		expect( request1.url ).toBe( `${ BaseUrl }maps/arena.csemap` );
		worker.onmessage!.call( worker as Worker,
			{ data: { id: request2.id, map: MapDocument } } as MessageEvent,
		);
		expect( terminate ).not.toHaveBeenCalled();
		await expect( second ).resolves.toEqual( MapDocument );
		worker.onmessage!.call( worker as Worker,
			{ data: { id: request1.id, map: MapDocument } } as MessageEvent,
		);
		await expect( first ).resolves.toEqual( MapDocument );
		expect( terminate ).toHaveBeenCalledTimes( 1 );
		expect( callback ).toHaveBeenCalledExactlyOnceWith( MapDocument );
		await expect( loader.Load( "unknown" ) ).rejects
			.toThrow( "Unknown map" );
		container.Dispose();
	},
);

it(
	"rejects an expired map and ignores the retired worker after retry",
	async () => {
		vi.useFakeTimers();
		const workers: Worker[] = [];
		vi.stubGlobal( "Worker", class {
			public onmessage: Worker["onmessage"] = null;

			public terminate = vi.fn();

			public postMessage = vi.fn();

			public constructor() {
				workers.push( this as unknown as Worker );
			}
		} );
		const loader = new CSMapLoader( Catalog, BaseUrl );
		const failed = expect( loader.Load( "arena" ) ).rejects
			.toThrow( "Map \"arena\" did not finish loading" );

		await vi.advanceTimersByTimeAsync( 30_000 );
		await failed;
		const [retired] = workers;
		expect( retired!.terminate ).toHaveBeenCalledOnce();

		const retry = loader.Load( "arena" );
		const active = workers[1]!;
		const deliver = ( worker: Worker, id: number ) => {
			worker.onmessage!.call(
				worker, { data: { id, map: MapDocument } } as MessageEvent,
			);
		};

		deliver( retired!, 2 );
		retired!.onmessageerror!.call( retired!, {} as MessageEvent );
		deliver( active, 1 );
		expect( active.terminate ).not.toHaveBeenCalled();
		deliver( active, 2 );
		await expect( retry ).resolves.toEqual( MapDocument );
		expect( active.terminate ).toHaveBeenCalledOnce();
		expect( vi.getTimerCount() ).toBe( 0 );
	},
);

it.each( [
	[ "worker error", "boot failed" ],
	[ "worker error without a message", "Map worker failed" ],
	[ "unreadable response", "Map worker returned unreadable data" ],
] )( "rejects every pending map on %s", async ( failure, message ) => {
	const worker = {
		onerror: null as Worker["onerror"],
		onmessageerror: null as Worker["onmessageerror"],
		postMessage: vi.fn(),
		terminate: vi.fn(),
	};

	vi.useFakeTimers();
	vi.stubGlobal( "Worker", class {
		public constructor() {
			return worker;
		}
	} );
	const loader = new CSMapLoader( Catalog, BaseUrl );
	const results = Promise.all( [
		expect( loader.Load( "arena" ) ).rejects.toThrow( message ),
		expect( loader.Load( "Arena" ) ).rejects.toThrow( message ),
	] );

	if ( failure === "unreadable response" ) {
		worker.onmessageerror!.call( worker as unknown as Worker,
			{} as MessageEvent );
	}
	else {
		worker.onerror!.call( worker as unknown as Worker, {
			message: failure === "worker error" ? message : "",
		} as ErrorEvent );
	}
	await results;
	expect( worker.terminate ).toHaveBeenCalledOnce();
	expect( vi.getTimerCount() ).toBe( 0 );
} );

it(
	"rejects ambiguous names, dispatch failures and mismatched map IDs",
	async () => {
		const worker = {
			onmessage: null as Worker["onmessage"],
			postMessage: vi.fn().mockImplementationOnce( () => {
				throw new Error( "Dispatch refused" );
			} ),
			terminate: vi.fn(),
		};

		vi.stubGlobal( "Worker", class {
			public constructor() {
				return worker;
			}
		} );
		const loader = new CSMapLoader( [
			Catalog[0]!, { ...Catalog[0]!, id: "other" },
		], BaseUrl );

		await expect( loader.Load( "Arena" ) ).rejects.toThrow( /Ambiguous/ );
		expect( worker.postMessage ).not.toHaveBeenCalled();
		await expect( loader.Load( "arena" ) ).rejects
			.toThrow( "Dispatch refused" );
		expect( worker.terminate ).toHaveBeenCalledOnce();

		const reply = expect( loader.Load( "arena" ) ).rejects
			.toThrow( "Expected map \"arena\", found \"other\"" );

		worker.onmessage!.call( worker as unknown as Worker, {
			data: { id: 2, map: { ...MapDocument, id: "other" } },
		} as MessageEvent );
		await reply;
		expect( worker.terminate ).toHaveBeenCalledTimes( 2 );
	},
);

it(
	"decodes both map formats and reports fetch and decode failures from the "
		+ "worker",
	async () => {
		const scope = {
			onmessage: null as ( ( event: MessageEvent ) => Promise<void> )
				| null,
			postMessage: vi.fn(),
		};
		const json = JSON.stringify( MapDocument );
		const fetch = vi.fn()
			.mockResolvedValueOnce( new Response( json ) )
			.mockResolvedValueOnce(
				new Response( Uint8Array.from( CompileMapDocument( json ) ) ),
			)
			.mockResolvedValueOnce( new Response( "", { status: 404 } ) )
			.mockResolvedValueOnce( new Response( "{" ) )
			.mockRejectedValueOnce( "Connection lost" );

		vi.stubGlobal( "self", scope );
		vi.stubGlobal( "fetch", fetch );
		await import( "../Source/Workers/MapLoaderWorker" );

		const paths = [
			"arena.csemap", "arena.csemapbin?rev=1", "missing.csemap",
			"invalid.csemap", "offline.csemap",
		];

		for ( const [id, path] of paths.entries() ) {
			await scope.onmessage!(
				{ data: { id, url: BaseUrl + path } } as MessageEvent,
			);
		}
		expect( fetch.mock.calls )
			.toEqual( paths.map( ( path ) => [BaseUrl + path] ) );
		expect( scope.postMessage.mock.calls ).toEqual( [
			[{ id: 0, map: MapDocument }],
			[{ id: 1, map: MapDocument }],
			[{ id: 2, error: "Map fetch failed (HTTP 404)" }],
			[{ id: 3, error: expect.any( String ) }],
			[{ id: 4, error: "Connection lost" }],
		] );
	},
);

it( "opens an initially empty authored map without resetting gameplay systems",
	async () => {
		const prepare = vi.fn().mockResolvedValue( { Label: "Prepared" } );
		class Prepared extends Component {
			public static PrepareMapProps = prepare;

			public Label = "";
		}
		class Plain extends Component {
		}
		const gameplay = {
			...MapDocument, id: "gameplay", name: "Gameplay",
			entities: [{
				name: "Player", localEntityId: "player", components: [
					{ type: "Prepared", props: { Label: "Authored" } },
					{ type: "Plain", props: {} },
				],
			}],
		};
		vi.stubGlobal( "Worker", class {
			public onmessage: Worker["onmessage"] = null;

			public terminate(): void {
			}

			public postMessage( { id, url }: { id: number; url: string; } ): void {
				this.onmessage!.call( this as unknown as Worker, {
					data: { id, map: url.endsWith( "/gameplay.csemap" )
						? gameplay : MapDocument },
				} as MessageEvent );
			}
		} );
		const ui = new FakePort();
		const ports = {
			render: new FakePort(), physics: new FakePort(),
			audio: new FakePort(), ui, assetBase: BaseUrl,
		};
		const registry = new SceneRegistry();
		registry.RegisterMapComponent( "Prepared", Prepared );
		registry.RegisterMapComponent( "Plain", Plain );
		const runtime = new CSGameLogicRuntime(
			ports as never, registry, undefined, undefined,
			undefined, undefined, null, [], [...Catalog, {
				id: "gameplay", name: "Gameplay", description: "",
				url: "maps/gameplay.csemap",
			}],
		);
		const { Scenes, Render, World } = runtime.Context;
		const clear = vi.spyOn( Render, "ClearScene" )
			.mockImplementation( () => {
				throw new Error(
					"An empty startup map must not reset the renderer.",
				);
			} );

		const requestWorkers = vi.fn();
		runtime.OnGameplayWorkersNeeded = requestWorkers;
		const boot = runtime.Boot();
		await vi.waitFor( () => {
			expect( Scenes.CurrentSceneId ).toBe( "arena" );
		}, { timeout: 200 } );
		await boot;
		expect( requestWorkers ).not.toHaveBeenCalled();
		expect( clear ).not.toHaveBeenCalled();
		expect( World.Count ).toBe( 0 );
		expect( Scenes.CurrentSceneId ).toBe( "arena" );
		ports.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 7 } );
		expect( runtime.Context.Time.FrameCount ).toBe( 0 );
		expect( ports.render.sent ).toContainEqual( expect.objectContaining( {
			frameId: 7,
		} ) );
		expect( ui.sent ).toContainEqual( {
			type: EUiMsg.LoadFinished, sceneId: "arena", cursor: "free",
		} );

		clear.mockRestore();
		const reset = vi.spyOn( runtime.Context.Physics, "ResetWorld" )
			.mockResolvedValue( undefined );
		const sync = vi.spyOn( Render, "Sync" )
			.mockReturnValue( CSTask.CompletedTask );
		const loading = Scenes.TryLoad( "gameplay" );

		await vi.waitFor( () => {
			expect( requestWorkers ).toHaveBeenCalledExactlyOnceWith( "gameplay" );
		} );
		expect( reset ).not.toHaveBeenCalled();
		ports.render.Receive( { type: ERenderMsg.Ready } );
		ports.physics.Receive( { state: EPhysState.Ready } );
		await expect( loading ).resolves.toBe( true );
		expect( reset ).toHaveBeenCalledOnce();
		expect( World.FindByName( "Player" )?.GetComponent( Prepared )?.Label )
			.toBe( "Prepared" );
		expect( prepare ).toHaveBeenCalledExactlyOnceWith(
			{ Label: "Authored" }, expect.any( Array ), Render,
		);
		ports.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 8 } );
		expect( runtime.Context.Time.FrameCount ).toBe( 1 );
		sync.mockRestore();
		reset.mockRestore();
	},
);

it( "rejects programmatic scenes in the engine map registry", async () => {
	const { default: EngineModule } = await import( "../Source/Engine/EngineModule" );
	const engine = new EngineModule();

	expect( () => engine.Scenes.Register( MapDocument ) )
		.toThrow( "Only authored maps can be loaded by the engine." );
	engine.Scenes.RegisterMap( Catalog[0]! );
	expect( engine.Scenes.SceneInfos ).toEqual( Catalog );
} );

it( "resolves core map components without project registrations", async () => {
	const { default: EngineModule } = await import( "../Source/Engine/EngineModule" );
	const engine = new EngineModule();

	engine.StartupModule();
	const types = [
		"CameraComponent", "FixedCamera", "Follower", "HudText", "Light",
		"MeshRenderer", "Spinner", "StrategyCamera",
	];
	const manifest = engine.Scenes.ResolveMapManifest( {
		...MapDocument, entities: [{
			name: "Fixture", localEntityId: "fixture",
			components: types.map( ( type ) => ( { type, props: {} } ) ),
		}],
	} );

	expect( manifest.entities[0]?.components.map( ( entry ) => entry.type.name ) )
		.toEqual( types.map( ( type ) => "C" + type ) );
	for ( const type of [
		"RigidBody", "MoverComponent", "SdfBody", "CSharpComponent",
		"JumpOnSpace", "PlatformMover", "Shooter", "TriggerZone",
	] ) {
		expect( () => engine.Scenes.ResolveMapManifest( {
			...MapDocument, entities: [{
				name: "Fixture", localEntityId: "fixture",
				components: [{ type, props: {} }],
			}],
		} ) ).toThrow( `Unknown map component "${ type }"` );
	}
} );

it( "loads legacy CMesh map records as MeshRenderer with a box preset", async () => {
	const { default: EngineModule } = await import( "../Source/Engine/EngineModule" );
	const engine = new EngineModule();
	engine.StartupModule();

	const map = ReadMapDocument( JSON.stringify( {
		...MapDocument, entities: [{
			name: "Fixture", localEntityId: "fixture",
			components: [{ type: "CMesh", props: {}, coordinateVersion: 2 }],
		}],
	} ) );
	const [entry] = engine.Scenes.ResolveMapManifest( map ).entities[0]!.components;
	expect( entry ).toMatchObject( {
		type: expect.objectContaining( { name: "CMeshRenderer" } ),
		props: { Preset: "Box" },
		coordinateVersion: 2,
	} );
} );

it( "resolves authored display names and previous component keys", () => {
	class CMeshRenderer extends Component {
	}
	class CUDPGate extends Component {
	}
	class CUDPGateOwner extends Component {
	}
	@ShowAs( "Tasker" )
	class CTaskComponent extends Component {
	}
	@ShowAs( "Tasker" )
	class COtherComponent extends Component {
	}
	const registry = new SceneRegistry();
	const cases = [
		["CMeshRenderer", "Mesh Renderer", CMeshRenderer],
		["CUDPGate", "UDPGate", CUDPGate],
		["CUDPGateOwner", "UDPGate Owner", CUDPGateOwner],
		["CTaskComponent", "Tasker", CTaskComponent],
	] as const;

	for ( const [legacyKey, , constructor] of cases ) {
		registry.RegisterMapComponent( legacyKey, constructor );
	}
	expect( () => {
		registry.RegisterMapComponent( "COtherComponent", COtherComponent );
	} ).toThrow( "Map component \"Tasker\" is already registered." );
	const map = {
		...MapDocument, entities: [{
			name: "Fixture", localEntityId: "fixture",
			components: cases.flatMap( ( [legacyKey, displayName] ) => [
				{ type: legacyKey, props: {} },
				{ type: displayName, props: {} },
			] ),
		}],
	};
	const components = registry.ResolveMapManifest( map ).entities[0]?.components;
	const resolved = components?.map( ( component ) => component.type );
	const expected = cases.flatMap( ( [, , type] ) => [type, type] );

	expect( resolved ).toEqual( expected );
} );

it( "rejects a blank component display name", () => {
	expect( () => ShowAs( "   " ) ).toThrow( TypeError );
} );

it( "requires a versioned map settings document with a string map ID", () => {
	expect( ParseMapSettings( "{\"FileVersion\":1,\"LoadFirst\":\"arena\"}" ) )
		.toEqual( { FileVersion: 1, LoadFirst: "arena" } );
	for ( const text of [
		"null", "{\"FileVersion\":2,\"LoadFirst\":\"arena\"}",
		"{\"FileVersion\":1,\"LoadFirst\":42}", "{\"FileVersion\":1}",
	] ) {
		expect( () => ParseMapSettings( text ) ).toThrow( /LoadFirst map ID/ );
	}
} );
it( "orders a startup map first and rejects a stale startup ID", () => {
	const fixture = mkdtempSync( join( tmpdir(), "cse-map-startup-" ) );
	const root = join( fixture, "Game" );
	const path = join( root, "Content", "Maps.json" );
	const project = {
		File: join( root, "Game.cseproject" ), Directory: root,
		Project: ParseProject( JSON.stringify( {
			Name: "Game", Modules: [
				{ Name: "Game", Entry: "Source/Game.ts" },
				{ Name: "Shared", Entry: "../Shared/Source/Shared.ts" },
				{ Name: "Parent", Entry: "../Source/Parent.ts" },
			],
		} ) ),
	};

	try {
		mkdirSync( join( root, "Content" ), { recursive: true } );
		const shared = join( fixture, "Shared", "Content" );
		mkdirSync( shared, { recursive: true } );
		writeFileSync( join( shared, "Shared.csemap" ),
			JSON.stringify( { ...MapDocument, id: "shared" } ) );
		for ( const id of ["arena", "training"] ) {
			writeFileSync( join( root, "Content", id + ".csemap" ),
				JSON.stringify( { ...MapDocument, id } ) );
		}
		const ids = () => ReadResolvedProjectMaps( project, true )
			.map( ( { asset } ) => asset.id );
		const configure = ( LoadFirst: string ) => writeFileSync(
			path, JSON.stringify( { FileVersion: 1, LoadFirst } ),
		);

		expect( ids() ).toEqual( ["arena", "training", "shared"] );
		configure( "" );
		expect( ids() ).toEqual( ["arena", "training", "shared"] );
		configure( "shared" );
		expect( ids() ).toEqual( ["shared", "arena", "training"] );
		configure( "deleted" );
		expect( ids ).toThrow( "Startup map \"deleted\" was not found." );
	} finally {
		rmSync( fixture, { recursive: true, force: true } );
	}
} );
it( "accepts positive entity scale and rejects malformed scale tuples", () => {
	const read = ( scale: unknown ) => ReadMapDocument( JSON.stringify( {
		...MapDocument, entities: [{
			name: "Scaled", localEntityId: "scaled", components: [], scale,
		}],
	} ) );

	expect( read( [2, 3, 5] ).entities[0]?.scale ).toEqual( [2, 3, 5] );
	for ( const scale of [2, [2, 3], [2, "3", 5], [2, 0, 5], [2, -3, 5]] ) {
		expect( () => read( scale ) ).toThrow( /invalid/i );
	}
} );

it( "rejects invalid headers, duplicate entity IDs and malformed components", () => {
	const entity = { name: "Fixture", localEntityId: "fixture", components: [] };
	expect( () => ReadMapDocument( "{}" ) ).toThrow( "Invalid entity map header" );
	expect( () => ReadMapDocument( JSON.stringify( {
		...MapDocument, entities: [entity, entity],
	} ) ) ).toThrow( "Duplicate map entity ID" );
	expect( () => ReadMapDocument( JSON.stringify( {
		...MapDocument, entities: [{ ...entity, components: [null] }],
	} ) ) ).toThrow( /invalid component/i );
} );

it( "preserves the legacy scene manager constructor", async () => {
	const api = await import( "../Source/Engine/Scenes/SceneManager" );
	expect( api.SceneManager ).toBe( api.CSSceneManager );
} );
