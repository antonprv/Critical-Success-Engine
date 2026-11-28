import { expect, it } from "vitest";
import {
	SaveSubsystem,
	CSSaveSubsystem,
} from "../../Modules/Engine/Save/Source/Index";
import {
	StorageSubsystem,
	CSStorageSubsystem,
} from "../../Modules/Engine/Storage/Source/Index";

it( "uses SaveSubsystem as the canonical constructor", () => {
	expect( SaveSubsystem.name ).toBe( "SaveSubsystem" );
	expect( CSSaveSubsystem ).toBe( SaveSubsystem );
} );

it( "uses StorageSubsystem as the canonical constructor", () => {
	expect( StorageSubsystem.name ).toBe( "StorageSubsystem" );
	expect( CSStorageSubsystem ).toBe( StorageSubsystem );
} );
