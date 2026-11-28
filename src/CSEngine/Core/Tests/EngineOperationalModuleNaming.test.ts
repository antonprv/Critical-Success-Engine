import { expect, it } from "vitest";
import { Module } from "../Source/Engine/Modules/ModuleManager";
import BakedLightingModule, {
	CSBakedLightingModule,
} from "../../Modules/Engine/BakedLighting/Source/BakedLightingModule";
import SaveModule, {
	CSSaveModule,
} from "../../Modules/Engine/Save/Source/SaveModule";
import StorageModule, {
	CSStorageModule,
} from "../../Modules/Engine/Storage/Source/StorageModule";
import WorldDataModule, {
	CSWorldDataModule,
} from "../../Modules/Engine/WorldData/Source/WorldDataModule";
import WorldPartitionModule, {
	CSWorldPartitionModule,
} from "../../Modules/Engine/WorldPartition/Source/WorldPartitionModule";
import WorldPersistenceModule, {
	CSWorldPersistenceModule,
} from "../../Modules/Engine/WorldPersistence/Source/WorldPersistenceModule";
import WorldRuntimeModule, {
	CSWorldRuntimeModule,
} from "../../Modules/Engine/WorldRuntime/Source/WorldRuntimeModule";
import LevelTransitionsModule, {
	CSLevelTransitionsModule,
} from "../../Modules/Engine/LevelTransitions/Source/LevelTransitionsModule";
import SdfModule from "../Source/Modules/Sdf/SdfModule";

it.each( [
	["BakedLightingModule", BakedLightingModule, CSBakedLightingModule],
	["SaveModule", SaveModule, CSSaveModule],
	["StorageModule", StorageModule, CSStorageModule],
	["WorldDataModule", WorldDataModule, CSWorldDataModule],
	["WorldPartitionModule", WorldPartitionModule, CSWorldPartitionModule],
	[
		"WorldPersistenceModule",
		WorldPersistenceModule,
		CSWorldPersistenceModule,
	],
	["WorldRuntimeModule", WorldRuntimeModule, CSWorldRuntimeModule],
	[
		"LevelTransitionsModule",
		LevelTransitionsModule,
		CSLevelTransitionsModule,
	],
] )(
	"uses canonical module name %s",
	( expectedName, ModuleClass, LegacyModule ) => {
		expect( ModuleClass.name ).toBe( expectedName );
		expect( LegacyModule ).toBe( ModuleClass );
		expect( new ModuleClass() ).toBeInstanceOf( Module );
	},
);

it( "keeps SdfModule on the canonical module lifecycle", () => {
	expect( SdfModule.name ).toBe( "SdfModule" );
	expect( new SdfModule() ).toBeInstanceOf( Module );
} );
