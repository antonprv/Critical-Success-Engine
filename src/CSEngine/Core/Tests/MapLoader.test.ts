import { Task } from "@cse/task";
import { ContainerBuilder } from "@cse/di";
import { afterEach, expect, it, vi } from "vitest";
import { CSMapLoader } from "../Source/Engine/Scenes/CSMapLoader";
import { IMapLoader } from "../Source/Engine/DI/Contracts";
import { EngineInstaller } from "../Source/Engine/DI/EngineInstaller";
import type { EngineContext } from "../Source/Engine/Core/EngineContext";
import { SceneManager } from "../Source/Engine/Scenes/SceneManager";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { Component } from "../Source/Engine/Core/Component";
import { ReadProjectMaps } from "../BuildTools/ProjectMapAssets";
import { ProjectDataHooks } from "../BuildTools/ProjectDataAssets";
import type { ResolvedProject } from "../BuildTools/ProjectResolution";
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

afterEach( () => vi.unstubAllGlobals() );

it(
	"emits the glTF and locally referenced resources from authored maps",
	async () => {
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
						components: [
							{ type: "CMesh", props: { Model: model } },
						],
					}],
				} ),
			);
			const project = {
				Directory: root,
				Project: { Data: [], Modules: [] },
			} as unknown as ResolvedProject;
			const emitFile = vi.fn();
			const hook = ProjectDataHooks( project ).generateBundle;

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
	"resolves map components through the registry before the scene spawns",
	() => {
		class CMarker extends Component {
			public Value = 0;
		}
		const registry = new SceneRegistry();
		const [asset] = Catalog;

		registry.RegisterMap( asset! );
		registry.RegisterMapComponent( "Marker", CMarker );
		expect( registry.SceneInfos ).toEqual( [asset] );
		expect( registry.GetMap( "arena" ) ).toEqual( asset );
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

		builder.Install( new EngineInstaller(), { Scenes } as EngineContext );
		const container = builder.Build();
		const loader = container.Resolve( IMapLoader );
		const callback = vi.fn();
		const first = loader.Load( "Arena", callback );
		const second = loader.Load( "arena" );

		expect( first ).toBeInstanceOf( Task );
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
