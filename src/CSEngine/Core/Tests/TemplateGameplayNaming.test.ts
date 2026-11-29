// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import {
	CSModuleManager, EModuleLoadingPhase, EModuleType, Module,
} from "../Source/Engine/Modules/ModuleManager";
import type { TComponentConstructor } from "../Source/Engine/Core/Component";
import { CSSceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { ReadMapDocument } from "../Source/Engine/Scenes/MapDocument";
import {
	ParseDataAsset,
	SerializeDataAsset,
} from "../Source/Engine/Data/DataAsset";
import FirstPersonModule from "../../../Templates/FirstPerson/Source/TemplateProjectModule";
import * as Hud from "../../../Templates/FirstPerson/Source/Scripts/FpsHud";
import * as Settings from "../../../Templates/FirstPerson/Source/Scripts/ViewSettings";
import * as View from "../../../Templates/FirstPerson/Source/Data/FirstPersonView";
import {
	CSGameInstaller,
} from "../../../Templates/FirstPerson/Source/GameInstaller";

const Root = resolve( import.meta.dirname, "../../../Templates/FirstPerson" );

it(
	"FirstPerson exports canonical constructors without changing legacy "
		+ "identity",
	() => {
		for ( const [api, legacy, canonical] of [
			[Hud, "FpsHud", "CFpsHud"],
			[Settings, "ViewSettings", "CViewSettings"],
			[View, "FirstPersonView", "CSFirstPersonView"],
		] as const ) {
			expect( Reflect.get( api, legacy ).name ).toBe( canonical );
			expect( Reflect.get( api, canonical ) )
				.toBe( Reflect.get( api, legacy ) );
		}
	},
);

it(
	"FirstPerson StartupModule resolves authored keys and editor names to "
		+ "canonical components",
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

		try {
			new FirstPersonModule().StartupModule();
			const authored = ReadMapDocument( readFileSync(
				resolve( Root, "Content/Maps/CharacterTest.csemap" ), "utf8",
			) );
			const keys = new Map<string, TComponentConstructor>( [
				["FpsHud", Hud.FpsHud],
				["ViewSettings", Settings.ViewSettings],
			] );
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
			const entries = manifest.entities.flatMap(
				entity => entity.components,
			);
			expect( entries.map( entry => entry.type.name ).sort() )
				.toEqual( ["CFpsHud", "CViewSettings"] );
			for ( const [index, entity] of map.entities.entries() ) {
				for ( const [i, entry] of entity.components.entries() ) {
					expect( manifest.entities[index]!.components[i]!.type )
						.toBe( keys.get( entry.type ) );
					expect( manifest.entities[index]!.components[i]!.props )
						.toEqual( entry.props );
				}
			}
			const editorMap = {
				...map,
				entities: map.entities.map( entity => ( {
					...entity,
					components: entity.components.map( entry => ( {
						...entry,
						type: entry.type === "FpsHud"
							? "Fps Hud"
							: "View Settings",
					} ) ),
				} ) ),
			};
			expect( engine.Scenes.ResolveMapManifest( editorMap ) )
				.toEqual( manifest );
			expect( engine.Installers ).toHaveLength( 1 );
			expect( engine.Installers[0] ).toBeInstanceOf( CSGameInstaller );
		} finally {
			spy.mockRestore();
		}
	},
);

it(
	"FirstPerson data class keeps the authored AssetType and serialized fields",
	() => {
		const source = readFileSync(
			resolve( Root, "Content/Data/FirstPersonView.csedata" ),
			"utf8",
		);
		const value = ParseDataAsset( View.FirstPersonView, source );
		expect( value.constructor.name ).toBe( "CSFirstPersonView" );
		expect( View.FirstPersonView.AssetType ).toBe( "FirstPersonView" );
		expect( JSON.parse( SerializeDataAsset( value ) ) )
			.toEqual( JSON.parse( source ) );
	},
);
