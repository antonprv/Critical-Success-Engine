// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { GameModule } from "../Source/Engine/Modules/ModuleManager.ts";
import BlankModule from
	"../../../Templates/Blank/Source/TemplateProjectModule.ts";
import CoinHuntModule from
	"../../../Templates/CoinHunt/Source/TemplateProjectModule.ts";
import FirstPersonModule from
	"../../../Templates/FirstPerson/Source/TemplateProjectModule.ts";
import ThirdPersonModule from
	"../../../Templates/ThirdPerson/Source/TemplateProjectModule.ts";
import TopDownModule from
	"../../../Templates/TopDown/Source/TemplateProjectModule.ts";
import {
	TemplateProjectModule as LegacyBlankModule,
} from "../../../Templates/Blank/Source/TemplateProjectModule.ts";
import {
	TemplateProjectModule as LegacyCoinHuntModule,
} from "../../../Templates/CoinHunt/Source/TemplateProjectModule.ts";
import {
	TemplateProjectModule as LegacyFirstPersonModule,
} from "../../../Templates/FirstPerson/Source/TemplateProjectModule.ts";
import {
	TemplateProjectModule as LegacyThirdPersonModule,
} from "../../../Templates/ThirdPerson/Source/TemplateProjectModule.ts";
import {
	TemplateProjectModule as LegacyTopDownModule,
} from "../../../Templates/TopDown/Source/TemplateProjectModule.ts";

describe( "game template entry modules", () => {
	it.each( [
		[
			"Blank",
			BlankModule,
			LegacyBlankModule,
			"BlankGameModule",
		],
		[
			"CoinHunt",
			CoinHuntModule,
			LegacyCoinHuntModule,
			"CoinHuntGameModule",
		],
		[
			"FirstPerson",
			FirstPersonModule,
			LegacyFirstPersonModule,
			"FirstPersonGameModule",
		],
		[
			"ThirdPerson",
			ThirdPersonModule,
			LegacyThirdPersonModule,
			"ThirdPersonGameModule",
		],
		[
			"TopDown",
			TopDownModule,
			LegacyTopDownModule,
			"TopDownGameModule",
		],
	] )(
		"%s exposes its descriptive module class",
		( _name, Module, LegacyModule, expectedName ) => {
			expect( Module.name ).toBe( expectedName );
			expect( LegacyModule ).toBe( Module );
			expect( new Module() ).toBeInstanceOf( GameModule );
			expect( new Module().IsGameModule() ).toBe( true );
		},
	);
} );
