// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import * as PublicApi from "../Source/Index";
import * as DirectApi from "../Source/Splats/GrassField";
import {
	CreateAabb,
	DenseSdfGrid,
	EditList,
	GrassField,
	GroundPlane,
	SdfField,
	ESdfShape,
	SurfaceAt,
} from "../Source/Index";
import type { SdfVolumeData } from "../Source/Engine/SdfVolumeData";
import { ReorientVolume } from "../Source/Engine/SdfVolumeData";

/** Flat ground at 0 over 8 x 8 m, a rock (material 7) on it at (2, 2). */
function Ground(): DenseSdfGrid {
	const list = new EditList();

	list.Add( {
		Shape: ESdfShape.Box,
		Position: [ 2, 0.4, 2 ],
		Params: [ 0.8, 0.6, 0.8, 0 ],
		MaterialId: 7,
	} );
	return new DenseSdfGrid(
		new SdfField( list, new GroundPlane( 0 ) ),
		CreateAabb( -4, -1, -4, 4, 2, 4 ),
		32,
	);
}

const Options = {
	Bounds: [ -3, -3, 3, 3 ] as [ number, number, number, number ],
	Density: 9,
	TrampleTexels: 32,
};

describe( "GrassField", () => {
	it(
		"keeps the canonical grass simulation and legacy constructor identical",
		() => {
			const canonical = Reflect.get( PublicApi, "CSSdfGrassField" );

			expect( GrassField.name ).toBe( "CSSdfGrassField" );
			expect( canonical ).toBe( GrassField );
			expect( Reflect.get( DirectApi, "CSSdfGrassField" ) )
				.toBe( canonical );
			expect( DirectApi.GrassField ).toBe( canonical );
			expect( GrassField.Stride ).toBe( 10 );
			const grid = Ground();
			const field = new GrassField( Options );
			const other = new canonical( Options );

			expect( other.Scatter( grid ) ).toBe( field.Scatter( grid ) );
			expect( other.Blades ).toEqual( field.Blades );
			field.Press( 0, 0.3, 0, 0.3 );
			other.Press( 0, 0.3, 0, 0.3 );
			field.Recover( 0.5 );
			other.Recover( 0.5 );
			const bytes = new Uint8Array( field.Texels ** 2 * 4 );
			const otherBytes = bytes.slice();

			field.Encode( bytes );
			other.Encode( otherBytes );
			expect( otherBytes ).toEqual( bytes );
		},
	);
	it( "grows and tramples grass on the XY plane of a Blender volume", () => {
		const legacy = Ground();
		const volume = ReorientVolume( legacy, "blender" );
		expect( SurfaceAt( volume, 2, -2 )!.Height ).toBeCloseTo(
			SurfaceAt( legacy, 2, 2 )!.Height,
		);
		expect( SurfaceAt( volume, 2, -2 )!.Material ).toBe( 7 );
		const field = new GrassField( Options );
		expect( field.Scatter( volume ) ).toBeGreaterThan( 250 );
		for ( let at = 0; at < field.Blades.length; at += GrassField.Stride ) {
			expect( Math.abs( field.Blades[at + 2]! ) ).toBeLessThan( 0.1 );
			expect( Math.abs( field.Blades[at]! - 2 ) < 0.7
				&& Math.abs( field.Blades[at + 1]! + 2 ) < 0.7 ).toBe( false );
		}
		field.Press( -1, -1, 0.1, 0.6 );
		expect(
			field.Trample.some( ( value, at ) => at % 3 === 2 && value > 0 ),
		).toBe( true );
		const trample = field.Trample.slice();
		field.Press( -1, -1, 10, 0.6 );
		expect( field.Trample ).toEqual( trample );
	} );

	it( "grows on the ground's materials, not on a rock", () => {
		const grid = Ground();
		const field = new GrassField( Options );

		// 6 x 6 m at 9 a square metre, less the rock's
		expect( field.Scatter( grid ) ).toBeGreaterThan( 250 );
		expect( field.Count ).toBeLessThan( 18 * 18 );

		for ( let b = 0; b < field.Count; b++ ) {
			const at = b * GrassField.Stride;
			const x = field.Blades[at]!;
			const z = field.Blades[at + 2]!;

			// on the ground, its material under the root, merging with it
			expect( Math.abs( field.Blades[at + 1]! ) ).toBeLessThan( 0.1 );
			expect( Math.abs( x - 2 ) < 0.7 && Math.abs( z - 2 ) < 0.7 )
				.toBe( false );
			expect( field.Blades[at + 6] ).toBe( 0 );
			expect( field.Blades[at + 9] ).toBe( 1 );
		}
		// its defaults
		expect(
			[
				field.Height,
				field.Width,
				field.Recovery,
				field.Wind,
				field.LodDistance,
			],
		)
			.toEqual( [ 0.35, 0.04, 2.5, 0.15, 12 ] );
		expect( new GrassField( { Bounds: [ 0, 0, 1, 1 ] } ).Texels )
			.toBe( 128 );

		// a mask without the ground's layer: roots of their own colour
		const apart = new GrassField( { ...Options, Mask: 2 } );

		apart.Scatter( grid );
		expect( apart.Blades[9] ).toBe( 0 );
	} );

	it( "is pressed flat under a ball and stands up again", () => {
		const field = new GrassField( { ...Options, Recover: 1 } );

		field.Scatter( Ground() );
		// a ball rolling at (0, 0.3, 0): flat under it, leaning away around it
		field.Press( 0, 0.3, 0, 0.3 );
		expect( field.FlatAt( 0, 0 ) ).toBeGreaterThan( 0.8 );
		expect( field.FlatAt( 0.35, 0 ) ).toBeGreaterThan( 0 );

		const n = field.Texels;
		const i = Math.floor( ( 0.35 + 3 ) / 6 * n );
		const j = Math.floor( ( 0 + 3 ) / 6 * n );

		expect( field.Trample[( i + j * n ) * 3] ).toBeGreaterThan( 0.9 );
		// far away, or flying over it: untouched
		expect( field.FlatAt( -2, -2 ) ).toBe( 0 );
		field.Press( -2, 3, -2, 0.3 );
		expect( field.FlatAt( -2, -2 ) ).toBe( 0 );
		// outside the grass
		expect( field.FlatAt( 9, 0 ) ).toBe( 0 );
		expect( field.FlatAt( 0, -9 ) ).toBe( 0 );
		// a lighter touch doesn't undo a deeper one
		const flat = field.FlatAt( 0, 0 );

		field.Press( 0, 0.5, 0, 0.3 );
		expect( field.FlatAt( 0, 0 ) ).toBe( flat );
		// right at a texel's centre: flat, leaning as it was
		const cx = -3 + ( 5 + 0.5 ) * 6 / n;

		field.Press( cx, 0.2, cx, 0.3 );
		expect( field.FlatAt( cx, cx ) ).toBeGreaterThan( 0.8 );

		// a second and it stood up again by e^-1
		field.Recover( 1 );
		expect( field.FlatAt( 0, 0 ) ).toBeCloseTo( flat * Math.exp( -1 ), 5 );

		// the map as bytes: direction around 128, flatness
		const bytes = new Uint8Array( n * n * 4 );

		field.Encode( bytes );
		expect( bytes[( i + j * n ) * 4] ).toBeGreaterThan( 230 );
		expect( bytes[( i + j * n ) * 4 + 3] ).toBe( 255 );
	} );

	it( "finds the surface under a point of a volume", () => {
		const grid = Ground();
		const ground = SurfaceAt( grid, -1, -1 )!;

		expect( ground.Y ).toBeCloseTo( 0, 1 );
		expect( [ ground.Material, ground.Layer, ground.Mix ] )
			.toEqual( [ 0, 0, 0 ] );
		expect( SurfaceAt( grid, 2, 2 )!.Material ).toBe( 7 );
		expect( SurfaceAt( grid, 2, 2 )!.Y ).toBeCloseTo( 1, 1 );
		// outside the volume
		expect( SurfaceAt( grid, -5, 0 ) ).toBeNull();
		expect( SurfaceAt( grid, 0, 5 ) ).toBeNull();

		// a column of air: no surface
		const air: SdfVolumeData = {
			Data: new Uint8Array( 2 * 2 * 2 * 4 ).fill( 255 ),
			Resolution: [ 2, 2, 2 ],
			Min: [ 0, 0, 0 ],
			Spacing: 1,
			Range: 1,
		};

		expect( SurfaceAt( air, 0.5, 0.5 ) ).toBeNull();
	} );
} );
