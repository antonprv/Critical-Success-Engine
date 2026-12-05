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
	type IDataAssetClass,
	type CSDataAsset,
} from "../Source/Engine/Data/DataAsset";
import FirstPersonModule from "../../../Templates/FirstPerson/Source/TemplateProjectModule";
import * as Hud from "../../../Templates/FirstPerson/Source/Scripts/FpsHud";
import * as Gun from "../../../Templates/FirstPerson/Source/Scripts/Shooter";
import * as Settings from "../../../Templates/FirstPerson/Source/Scripts/ViewSettings";
import * as View from "../../../Templates/FirstPerson/Source/Data/FirstPersonView";
import {
	CSGameInstaller,
} from "../../../Templates/FirstPerson/Source/GameInstaller";

import ThirdPersonModule from
	"../../../Templates/ThirdPerson/Source/TemplateProjectModule";
import * as Distance from "../../../Templates/ThirdPerson/Source/Scripts/CameraDistance";
import * as DistanceHud from "../../../Templates/ThirdPerson/Source/Scripts/DistanceHud";
import * as Camera from "../../../Templates/ThirdPerson/Source/Data/ThirdPersonCamera";
import {
	CSGameInstaller as ThirdPersonInstaller,
} from "../../../Templates/ThirdPerson/Source/GameInstaller";

import TopDownModule from
	"../../../Templates/TopDown/Source/TemplateProjectModule";
import * as Pads from "../../../Templates/TopDown/Source/Scripts/Pads";
import * as Setup from "../../../Templates/TopDown/Source/Scripts/TopDownCameraSetup";
import * as TopCamera from "../../../Templates/TopDown/Source/Data/TopDownCamera";
import {
	CSGameInstaller as TopDownInstaller,
} from "../../../Templates/TopDown/Source/GameInstaller";

import CoinHuntModule from "../../../Templates/CoinHunt/Source/TemplateProjectModule";
import * as CoinHunt from "../../../Templates/CoinHunt/Source/Scripts/CoinHunt";
import * as Rules from "../../../Templates/CoinHunt/Source/Data/CoinHuntRules";
import {
	CSGameInstaller as CoinInstaller,
} from "../../../Templates/CoinHunt/Source/GameInstaller";
import {
	IRound,
	IStreaks,
} from "../../../Templates/CoinHunt/Source/Contracts/CoinHunt.contract.ts";
import { ImplementsContract } from "@cse/scripting";

const Cases = [
	{
		template: "FirstPerson",
		map: "CharacterTest",
		module: FirstPersonModule,
		installer: CSGameInstaller,
		components: [
			[Hud, "FpsHud", "CFpsHud", "Fps Hud", 1],
			[Gun, "Shooter", "CShooter", "Shooter", 1],
			[Settings, "ViewSettings", "CViewSettings", "View Settings", 1],
		],
		asset: [View, "FirstPersonView", "CSFirstPersonView"],
	},
	{
		template: "ThirdPerson",
		map: "ThirdPerson",
		module: ThirdPersonModule,
		installer: ThirdPersonInstaller,
		components: [
			[
				Distance,
				"CameraDistance",
				"CCameraDistance",
				"Camera Distance",
				1,
			],
			[DistanceHud, "DistanceHud", "CDistanceHud", "Distance Hud", 1],
		],
		asset: [Camera, "ThirdPersonCamera", "CSThirdPersonCamera"],
	},
	{
		template: "TopDown",
		map: "TopDown",
		module: TopDownModule,
		installer: TopDownInstaller,
		components: [
			[Pads, "VisitPad", "CVisitPad", "Visit Pad", 4],
			[Pads, "PadCounter", "CPadCounter", "Pad Counter", 1],
			[
				Setup,
				"TopDownCameraSetup",
				"CTopDownCameraSetup",
				"Top Down Camera Setup",
				1,
			],
		],
		asset: [TopCamera, "TopDownCamera", "CSTopDownCamera"],
	},
	{
		template: "CoinHunt",
		map: "CoinHunt",
		module: CoinHuntModule,
		installer: CoinInstaller,
		components: [
			[CoinHunt, "Coin", "CCoin", "Coin", 9],
			[CoinHunt, "FallRespawn", "CFallRespawn", "Fall Respawn", 1],
			[CoinHunt, "GameRules", "CGameRules", "Game Rules", 1],
		],
		asset: [Rules, "CoinHuntRules", "CSCoinHuntRules"],
	},
] as const;

it.each( Cases )(
	"$template exports canonical constructors without changing legacy identity",
	( { components, asset } ) => {
		for ( const [api, legacy, canonical] of [...components, asset] ) {
			expect( Reflect.get( api, legacy ).name ).toBe( canonical );
			expect( Reflect.get( api, canonical ) )
				.toBe( Reflect.get( api, legacy ) );
		}
	},
);

it.each( Cases )(
	"$template StartupModule resolves authored keys and editor names",
	async (
		{ template, map: mapName, module: Game, installer, components },
	) => {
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
			new Game().StartupModule();
			const authored = ReadMapDocument( readFileSync(
				resolve( import.meta.dirname, "../../../Templates", template,
					"Content/Maps", mapName + ".csemap" ), "utf8",
			) );
			const keys = new Map<string, TComponentConstructor>(
				components.map(
					( [api, legacy] ) => [legacy, Reflect.get( api, legacy )],
				),
			);
			const display = new Map<string, string>(
				components.map( ( [, legacy, , name] ) => [legacy, name] ),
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
			const entries = manifest.entities.flatMap(
				entity => entity.components,
			);
			expect( entries.map( entry => entry.type.name ).sort() )
				.toEqual(
					components.flatMap(
						( [, , canonical, , count] ) => Array<string>( count )
							.fill( canonical ),
					).sort(),
				);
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
						...entry, type: display.get( entry.type )!,
					} ) ),
				} ) ),
			};
			expect( engine.Scenes.ResolveMapManifest( editorMap ) )
				.toEqual( manifest );
			expect( engine.Installers ).toHaveLength( 1 );
			expect( engine.Installers[0] ).toBeInstanceOf( installer );
		} finally {
			spy.mockRestore();
		}
	},
);

it.each( Cases )(
	"$template data class keeps the authored AssetType and serialized fields",
	( { template, asset: [api, legacy, canonical] } ) => {
		const source = readFileSync(
			resolve( import.meta.dirname, "../../../Templates", template,
				"Content/Data", legacy + ".csedata" ), "utf8",
		);
		const Type = Reflect.get( api, legacy ) as IDataAssetClass<CSDataAsset>;
		const value = ParseDataAsset( Type, source );
		expect( value.constructor.name ).toBe( canonical );
		expect( Type.AssetType ).toBe( legacy );
		expect( JSON.parse( SerializeDataAsset( value ) ) )
			.toEqual( JSON.parse( source ) );
	},
);

it(
	"CoinHunt preserves contract identity on the canonical rules component",
	() => {
		const canonical = Reflect.get(
			CoinHunt,
			"CGameRules",
		) as typeof CoinHunt.GameRules;
		expect( canonical ).toBe( CoinHunt.GameRules );
		const rules = new canonical();
		expect( ImplementsContract( rules, IRound ) ).toBe( true );
		expect( IRound.Name ).toBe( "TemplateProject.IRound" );
		expect( IStreaks.Name ).toBe( "TemplateProject.IStreaks" );
		rules.Total = 9;
		rules.Collected = 2;
		rules.TimeLeft = 42;
		expect( [rules.CoinsLeft(), rules.SecondsLeft()] ).toEqual( [7, 42] );
	},
);
