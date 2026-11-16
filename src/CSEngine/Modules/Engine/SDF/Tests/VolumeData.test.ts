// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	CopyVolumePart, RegionOf, ReorientVolume, type SdfVolumeData, type VolumeRegion,
} from "../Source/Engine/SdfVolumeData";

const Grid = (): SdfVolumeData => ( {
	Resolution: [ 5, 4, 3 ], Min: [ 0, 0, 0 ], Spacing: 1, Range: 8,
	Data: Uint8Array.from( { length: 5 * 4 * 3 * 4 }, ( _, i ) => i ),
} );

describe( "compact sampled volume regions", () => {
	it( "rotates asymmetric grids and compact edits about the same texel centres", () => {
		const source: SdfVolumeData = { ...Grid(), Min: [2, 4, -9] };
		const rotated = ReorientVolume( source, "blender" );
		expect( rotated ).toMatchObject( { Basis: "blender", Resolution: [5, 3, 4], Min: [2, 6, 4] } );
		// Legacy (2,1,0) is Blender (2,2,1) within the rotated grid.
		expect( rotated.Data.slice( 108, 112 ) ).toEqual( source.Data.slice( 28, 32 ) );
		const edit: SdfVolumeData = {
			...source, Region: [1, 0, 1, 2, 3, 1], Data: new Uint8Array( 24 ).fill( 255 ),
		};
		const rotatedEdit = ReorientVolume( edit, "blender" );
		expect( RegionOf( rotatedEdit ) ).toEqual( [1, 1, 0, 2, 1, 3] );
		CopyVolumePart( rotated.Data, rotatedEdit );
		CopyVolumePart( source.Data, edit );
		const restored = ReorientVolume( rotated, "legacy" );
		expect( restored.Min ).toEqual( source.Min );
		expect( restored.Data ).toEqual( source.Data );
	} );

	it( "normalizes whole grids and legacy slices", () => {
		const grid = Grid();

		expect( RegionOf( grid ) ).toEqual( [ 0, 0, 0, 5, 4, 3 ] );
		const part = { ...grid, First: 1, Data: grid.Data.slice( 80, 160 ) };
		const target = new Uint8Array( grid.Data.length ).fill( 77 );

		expect( RegionOf( part ) ).toEqual( [ 0, 0, 1, 5, 4, 1 ] );
		CopyVolumePart( target, part );
		expect( target.slice( 80, 160 ) ).toEqual( part.Data );
		expect( target.slice( 0, 80 ).every( ( n ) => n === 77 ) ).toBe( true );
	} );

	it.each( [
		[ 1, 1, 1, 3, 2, 2 ], [ 0, 1, 0, 5, 2, 3 ],
	] )(
		"copies XYZ rows while retaining every outside byte (%j)",
		( ...box ) => {
			const grid = Grid();
			const region = box as unknown as VolumeRegion;
			const [ x, y, z, width, height, depth ] = region;
			const data = new Uint8Array( width * height * depth * 4 );

			for ( let i = 0; i < data.length; i++ ) {
				data[i] = i % 255;
			}
			const part = { ...grid, First: 99, Region: region, Data: data };
			const target = new Uint8Array( grid.Data.length ).fill( 255 );

			CopyVolumePart( target, part );
			let at = 0;

			for ( let k = 0; k < 3; k++ ) {
				for ( let j = 0; j < 4; j++ ) {
					for ( let i = 0; i < 5; i++ ) {
						const inside = i >= x && i < x + width && j >= y
						&& j < y + height && k >= z && k < z + depth;
						const cell = ( i + j * 5 + k * 20 ) * 4;

						expect( target.slice( cell, cell + 4 ) ).toEqual( inside
							? data.slice( at, at += 4 )
							: new Uint8Array( 4 ).fill( 255 ) );
					}
				}
			}
		},
	);

	it.each( [
		[ -1, 0, 0, 1, 1, 1 ], [ 0.5, 0, 0, 1, 1, 1 ],
		[ 0, 0, 0, 0, 1, 1 ], [ 0, 0, 0, 1.5, 1, 1 ],
		[ 5, 0, 0, 1, 1, 1 ], [ 0, 4, 0, 1, 1, 1 ],
		[ 0, 0, 3, 1, 1, 1 ],
	] )( "rejects invalid texel bounds (%j)", ( ...region ) => {
		expect( () => RegionOf( {
			...Grid(), Region: region as unknown as VolumeRegion,
		} ) ).toThrow( "outside its grid" );
	} );

	it( "rejects mismatched region bytes", () => {
		expect( () => RegionOf( {
			...Grid(), Region: [ 0, 0, 0, 1, 1, 1 ],
		} ) ).toThrow( "wrong byte length" );
	} );
} );
