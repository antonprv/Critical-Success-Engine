// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import {
	ComponentSubsystems,
	DefaultComponentPresentation,
	IsComponentPresentation,
} from "../Source/Engine/Core/ComponentPresentation";

it(
	"defines the shared subsystem vocabulary and neutral custom fallback",
	() => {
		expect( ComponentSubsystems ).toEqual( [
			"transform", "render", "lighting", "physics", "animation",
			"audio", "ui", "gameplay", "custom",
		] );
		expect( DefaultComponentPresentation ).toEqual( {
			Icon: "extension",
			Subsystem: "custom",
		} );
		expect( Object.isFrozen( DefaultComponentPresentation ) ).toBe( true );
	},
);

it( "accepts a known Material Icon and semantic subsystem", () => {
	expect( IsComponentPresentation( {
		Icon: "view_in_ar",
		Subsystem: "render",
	} ) ).toBe( true );
} );

it( "rejects non-objects, invalid icons and unknown subsystems", () => {
	expect( IsComponentPresentation( null ) ).toBe( false );
	expect( IsComponentPresentation( undefined ) ).toBe( false );
	expect( IsComponentPresentation( "render" ) ).toBe( false );
	expect( IsComponentPresentation( { Icon: 1, Subsystem: "custom" } ) )
		.toBe( false );
	expect( IsComponentPresentation( { Icon: "", Subsystem: "custom" } ) )
		.toBe( false );
	expect(
		IsComponentPresentation( { Icon: "not-an-icon", Subsystem: "custom" } ),
	).toBe( false );
	expect( IsComponentPresentation( { Icon: "extension", Subsystem: 1 } ) )
		.toBe( false );
	expect(
		IsComponentPresentation( { Icon: "extension", Subsystem: "unknown" } ),
	).toBe( false );
} );
