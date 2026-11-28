import { expect, it } from "vitest";
import LevelTransitionsModule, {
	LevelTransitionsModule as NamedModule,
	CSLevelTransitionsModule,
} from "../../Modules/Engine/LevelTransitions/Source/LevelTransitionsModule.ts";

it( "uses the readable module name without changing its identity", () => {
	expect( LevelTransitionsModule.name ).toBe( "LevelTransitionsModule" );
	expect( NamedModule ).toBe( LevelTransitionsModule );
	expect( CSLevelTransitionsModule ).toBe( LevelTransitionsModule );
} );
