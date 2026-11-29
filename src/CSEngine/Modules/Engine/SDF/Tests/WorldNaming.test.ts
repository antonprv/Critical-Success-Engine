// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import * as Sdf from "../Source/Index";
import * as Spatial from "../Source/Spatial/Bvh";
import * as Volume from "../Source/Bricks/SdfVolume";
import * as World from "../Source/World/SdfWorld";

it.each( [
	[ Spatial, "Bvh", "CSSdfBvh" ],
	[ Volume, "SdfVolume", "CSSdfVolume" ],
	[ World, "SdfWorld", "CSSdfWorld" ],
] as const )( "keeps direct and barrel constructor identity for %s %s",
	( api, legacy, canonical ) => {
		const previous = Reflect.get( api, legacy );
		expect( previous.name ).toBe( canonical );
		expect( Reflect.get( api, canonical ) ).toBe( previous );
		expect( Reflect.get( Sdf, legacy ) ).toBe( previous );
		expect( Reflect.get( Sdf, canonical ) ).toBe( previous );
	},
);

it( "keeps BVH query and refit behavior on the canonical constructor", () => {
	const tree = new Sdf.Bvh();
	const box = Sdf.CreateAabb( -1, -1, -1, 1, 1, 1 );

	expect( tree.constructor.name ).toBe( "CSSdfBvh" );
	tree.Build( [ { Id: 7, Box: box } ] );
	expect( tree.Query( box ) ).toEqual( [ 7 ] );
	tree.Refit( 7, Sdf.CreateAabb( 3, 3, 3, 4, 4, 4 ) );
	expect( tree.Query( box ) ).toEqual( [] );
} );

it(
	"restores the canonical world and retains the same edit and cache data",
	() => {
		const base = Sdf.SdfBakedLayer.Bake(
			new Sdf.CSSdfField(
				new Sdf.CSSdfEditList(),
				new Sdf.GroundPlane( 0 ),
			),
			{ Bounds: Sdf.CreateAabb( -2, -2, -2, 2, 2, 2 ), Spacing: 0.5 },
		);
		const world = new Sdf.SdfWorld( base, { MaxEdits: 2 } );

		world.Add( {
			Shape: Sdf.ESdfShape.Sphere,
			Position: [ 0, 1, 0 ],
			Params: [ 0.5, 0, 0, 0 ],
		} );
		const bytes = world.Edits.Serialize();
		const replica = Sdf.SdfWorld.FromBase(
			base.Serialize(), { MaxEdits: 2 }, bytes,
		);
		const cache = new Sdf.SdfVolume( replica.Field, {
			Spacing: 0.5, MapSize: 2, AtlasSize: [ 20, 20, 20 ],
		} );

		try {
			expect( replica.constructor.name ).toBe( "CSSdfWorld" );
			expect( cache.constructor.name ).toBe( "CSSdfVolume" );
			expect( replica.Field ).toBeInstanceOf( Sdf.CSSdfField );
			expect( new Uint8Array( replica.Edits.Serialize() ) )
				.toEqual( new Uint8Array( bytes ) );
			expect( replica.Field.Distance( 0, 1, 0 ) )
				.toBe( world.Field.Distance( 0, 1, 0 ) );
			expect( cache.Map.Cells.length ).toBe( 8 );
		} finally {
			cache.Dispose();
		}
	},
);
