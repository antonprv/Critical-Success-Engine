import { expect, it } from "vitest";
import { CLandingToast, LandingToast } from "../../../Templates/Blank/Source/Scripts/LandingToast";
import {
	CSGameInstaller as BlankGameInstaller,
	GameInstaller as LegacyBlankGameInstaller,
} from "../../../Templates/Blank/Source/GameInstaller";
import {
	CSGameInstaller as CoinHuntGameInstaller,
	GameInstaller as LegacyCoinHuntGameInstaller,
} from "../../../Templates/CoinHunt/Source/GameInstaller";
import {
	CSGameInstaller as FirstPersonGameInstaller,
	GameInstaller as LegacyFirstPersonGameInstaller,
} from "../../../Templates/FirstPerson/Source/GameInstaller";
import {
	CSGameInstaller as ThirdPersonGameInstaller,
	GameInstaller as LegacyThirdPersonGameInstaller,
} from "../../../Templates/ThirdPerson/Source/GameInstaller";
import {
	CSGameInstaller as TopDownGameInstaller,
	GameInstaller as LegacyTopDownGameInstaller,
} from "../../../Templates/TopDown/Source/GameInstaller";

it.each( [
	[ "Blank", BlankGameInstaller, LegacyBlankGameInstaller ],
	[ "CoinHunt", CoinHuntGameInstaller, LegacyCoinHuntGameInstaller ],
	[ "FirstPerson", FirstPersonGameInstaller, LegacyFirstPersonGameInstaller ],
	[ "ThirdPerson", ThirdPersonGameInstaller, LegacyThirdPersonGameInstaller ],
	[ "TopDown", TopDownGameInstaller, LegacyTopDownGameInstaller ],
] )(
	"%s exposes the canonical installer constructor name",
	( _, Installer, LegacyInstaller ) => {
		expect( Installer.name ).toBe( "CSGameInstaller" );
		expect( LegacyInstaller ).toBe( Installer );
	},
);

it( "uses canonical landing component name", () => {
	expect( CLandingToast.name ).toBe( "CLandingToast" );
	expect( LandingToast ).toBe( CLandingToast );
} );
