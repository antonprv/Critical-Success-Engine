import { DataUtils, HalfFloatType, NearestFilter } from "three/webgpu";
import { expect, it } from "vitest";
import { PackProbeField } from "../Source/PackProbeField.ts";

it(
	"validates range and band and preserves zero with a subnormal range",
	() => {
		const field = {
			size: [1, 1, 1],
			band: 2,
			probes: [new Float64Array( 27 )],
		} as const;
		expect( () => PackProbeField( field, 9, 0 ) )
			.toThrow( "range must be finite and positive" );
		expect( () => PackProbeField( { ...field, band: 1 }, 9 ) )
			.toThrow( "Probe band does not match" );
		const atlas = PackProbeField( field, 9, Number.MIN_VALUE );

		try {
			expect( atlas.image.width ).toBe( 9 );
			expect( Array.from( atlas.image.data! ) )
				.toEqual(
					Array.from( { length: 9 }, () => [128, 128, 128, 1] )
						.flat(),
				);
		} finally {
			atlas.dispose();
		}
	},
);

it( "packs signed coefficients and validity across slices", () => {
	const probe = Float64Array.from( { length: 12 }, ( _, i ) => i - 2 );
	const field = {
		size: [1, 1, 2],
		band: 1,
		probes: [undefined, probe],
	} as const;
	const texture = PackProbeField( field, 4 );

	try {
		expect( texture.image ).toMatchObject( { width: 4, height: 2 } );
		expect( texture.type ).toBe( HalfFloatType );
		expect( texture.minFilter ).toBe( NearestFilter );
		const data = Array.from( texture.image.data!, DataUtils.fromHalfFloat );
		expect( data.slice( 0, 16 ) ).toEqual( Array( 16 ).fill( 0 ) );
		expect( data.slice( 16 ) )
			.toEqual( [-2, -1, 0, 1, 1, 2, 3, 1, 4, 5, 6, 1, 7, 8, 9, 1] );
		expect( () => PackProbeField( field, 3 ) ).toThrow( RangeError );
	} finally {
		texture.dispose();
	}
} );


it(
	"packs signed RGBA8 coefficients with a multiplier and reserves zero alpha",
	() => {
		const probe = Float64Array.of( -2, 0, 1, 0, 0, 0, 4, -4, 0, 0, 0, 0 );
		const field = {
			size: [1, 1, 2],
			band: 1,
			probes: [undefined, probe],
		} as const;
		const atlas = PackProbeField( field, 4, 4 );

		try {
			const bytes = atlas.image.data as Uint8Array;
			expect( bytes ).toBeInstanceOf( Uint8Array );
			expect( [...bytes.slice( 0, 16 )] )
				.toEqual( Array( 16 ).fill( 0 ) );
			expect( [...bytes.slice( 20, 24 )] ).toEqual( [128, 128, 128, 1] );
			expect( [...bytes.slice( 24, 28 )] ).toEqual( [255, 1, 128, 255] );
			for ( let channel = 0; channel < 3; channel++ ) {
				const decoded = ( bytes[16 + channel]! - 128 )
				/ 127
				* bytes[19]!
				/ 255
				* 4;
				expect( Math.abs( decoded - probe[channel]! ) )
					.toBeLessThan( 0.009 );
			}
			expect( () => PackProbeField( field, 4, 2 ) ).toThrow( RangeError );
		} finally {
			atlas.dispose();
		}
	},
);
