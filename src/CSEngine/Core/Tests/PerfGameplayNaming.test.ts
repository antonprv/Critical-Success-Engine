// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import {
	CSModuleManager, EModuleLoadingPhase, EModuleType, Module,
} from "../Source/Engine/Modules/ModuleManager";
import { CSSceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import {
	DefaultComponentDisplayName,
} from "../Source/Engine/Core/ComponentNames";
import { ImplementsContract } from "@cse/scripting";
import PerfSuiteModule from "../../../Perf/PerfSuite/Source/PerfSuiteModule";
import {
	IClock,
	ICounter,
} from "../../../Perf/PerfSuite/Source/Contracts/Perf.contract.ts";
import * as Ball from "../../../Perf/PerfSuite/Source/Scripts/BallGun";
import * as Fly from "../../../Perf/PerfSuite/Source/Scripts/Flyover";
import * as Interop from "../../../Perf/PerfSuite/Source/Scripts/Interop";
import * as Orbit from "../../../Perf/PerfSuite/Source/Scripts/Orbit";
import * as Cannon from "../../../Perf/PerfSuite/Source/Scripts/SdfCannon";
import * as Digger from "../../../Perf/PerfSuite/Source/Scripts/SdfDigger";
import * as Shuttle from "../../../Perf/PerfSuite/Source/Scripts/Shuttle";
import * as Spin from "../../../Perf/PerfSuite/Source/Scripts/Spin";
import * as Splat from "../../../Perf/PerfSuite/Source/Scripts/SplatGun";
import * as Ui from "../../../Perf/PerfSuite/Source/Scripts/UiLoad";

const Cases = [
	[ Ball, "BallGun" ],
	[ Fly, "Flyover" ],
	[ Interop, "InteropLoad" ],
	[ Orbit, "Orbit" ],
	[ Cannon, "SdfCannon" ],
	[ Cannon, "Launch" ],
	[ Digger, "SdfDigger" ],
	[ Shuttle, "Shuttle" ],
	[ Spin, "Spin" ],
	[ Splat, "SplatGun" ],
	[ Ui, "UiLoad" ],
] as const;

it.each( Cases )(
	"preserves constructor identity for %s %s",
	( api, legacy ) => {
		const before = Reflect.get( api, legacy );

		expect( before.name ).toBe( "C" + legacy );
		expect( Reflect.get( api, "C" + legacy ) ).toBe( before );
	},
);

it(
	"resolves every authored PerfSuite component with unchanged map keys",
	async () => {
		class TestEngine extends Module {
			public readonly Scenes = new CSSceneRegistry();

			public readonly Installers: unknown[] = [];
		}

		const manager = new CSModuleManager();
		manager.Register( {
			Name: "Engine",
			Type: EModuleType.Runtime,
			LoadingPhase: EModuleLoadingPhase.Default,
			Load: async () => ( { default: TestEngine } ),
		} );
		const engine = await manager.LoadModuleChecked<TestEngine>( "Engine" );
		const spy = vi.spyOn( CSModuleManager, "Get" )
			.mockReturnValue( manager );
		const register = vi.spyOn( engine.Scenes, "RegisterMapComponent" );
		const keys = new Map<string, unknown>(
			Cases.filter( ( [, name] ) => name !== "Launch" )
				.map( ( [api, name] ) => [name, Reflect.get( api, name )] ),
		);
		const counts = new Map<string, number>();

		try {
			new PerfSuiteModule().StartupModule();
			expect( register.mock.calls.map( ( [name] ) => name ).sort() )
				.toEqual( [...keys.keys()].sort() );
			for ( const [name, ctor] of register.mock.calls ) {
				expect( ctor.name ).toBe( "C" + name );
				expect( ctor ).toBe( keys.get( name ) );
			}
			const root = resolve(
				import.meta.dirname,
				"../../../Perf/PerfSuite/Content/Maps",
			);
			const files = readdirSync( root )
				.filter( name => name.endsWith( ".csemap" ) );

			expect( files ).toHaveLength( 19 );
			for ( const file of files ) {
				const authored = ReadMapDocument(
					readFileSync( resolve( root, file ), "utf8" ),
				);
				const map = {
					...authored,
					entities: authored.entities.map( entity => ( {
						...entity,
						components: entity.components.filter(
							entry => keys.has( entry.type ),
						),
					} ) ).filter( entity => entity.components.length > 0 ),
				};
				const manifest = engine.Scenes.ResolveMapManifest( map );

				for ( const [i, entity] of map.entities.entries() ) {
					for ( const [j, entry] of entity.components.entries() ) {
						const actual = manifest.entities[i]!.components[j]!;
						expect( actual.type ).toBe( keys.get( entry.type ) );
						expect( actual.props ).toEqual( entry.props );
						counts.set(
							entry.type,
							( counts.get( entry.type ) ?? 0 ) + 1,
						);
					}
				}
				const editorMap = {
					...map,
					entities: map.entities.map( entity => ( {
						...entity,
						components: entity.components.map( entry => ( {
							...entry,
							type: DefaultComponentDisplayName( entry.type ),
						} ) ),
					} ) ),
				};
				expect( engine.Scenes.ResolveMapManifest( editorMap ) )
					.toEqual( manifest );
			}
			expect( Object.fromEntries( counts ) ).toEqual( {
				Orbit: 256, Spin: 3, Shuttle: 1, BallGun: 1, InteropLoad: 1,
				UiLoad: 1, SdfDigger: 5, SplatGun: 2, SdfCannon: 1, Flyover: 2,
			} );
			expect( engine.Installers ).toHaveLength( 1 );
		} finally {
			register.mockRestore();
			spy.mockRestore();
		}
	},
);

it( "keeps the interop contract and clock behavior", () => {
	const canonical = Reflect.get(
		Interop,
		"CInteropLoad",
	) as typeof Interop.InteropLoad;

	expect( canonical ).toBe( Interop.InteropLoad );
	const clock = new canonical();

	expect( ImplementsContract( clock, IClock ) ).toBe( true );
	expect( IClock.Name ).toBe( "PerfSuite.IClock" );
	expect( ICounter.Name ).toBe( "PerfSuite.ICounter" );
	expect( clock.Now() ).toBe( 0 );
} );
