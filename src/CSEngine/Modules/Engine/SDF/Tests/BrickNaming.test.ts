// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";
import * as Atlas from "../Source/Bricks/BrickAtlas";
import * as Map from "../Source/Bricks/BrickMap";
import * as Grid from "../Source/Bricks/DenseGrid";

it.each( [
	[Atlas, "BrickAtlas", "CSSdfBrickAtlas"],
	[Map, "BrickMap", "CSSdfBrickMap"],
	[Grid, "DenseSdfGrid", "CSDenseSdfGrid"],
] as const )( "keeps direct and barrel constructor identity for %s %s",
	( api, legacy, canonical ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it( "creates canonical brick storage in the real volume", () => {
	const field = new Sdf.SdfField( new Sdf.EditList() );
	const volume = new Sdf.SdfVolume( field, {
		Spacing: 1, MapSize: 2, AtlasSize: [ 20, 20, 20 ],
	} );

	try {
		expect( volume.Map.constructor.name ).toBe( "CSSdfBrickMap" );
		expect( volume.Atlas.constructor.name ).toBe( "CSSdfBrickAtlas" );
		expect( volume.Map ).toBeInstanceOf( Sdf.BrickMap );
		expect( volume.Atlas ).toBeInstanceOf( Sdf.BrickAtlas );
		expect( volume.Map.Cells.length ).toBe( 8 );
		expect( volume.Atlas.Capacity ).toBe( 8 );
	} finally {
		volume.Dispose();
	}
} );
