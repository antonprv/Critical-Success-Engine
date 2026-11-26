import { expect, it } from "vitest";
import { ProbeDepthMoments } from "../../Modules/Editor/LightBaker/Source/ProbeDepthMoments.ts";

it( "retains directional front and back hits and maps empty directions to far depth", () => {
	const faces = Array.from( { length: 6 }, ( _, index ) => ( {
		albedo: Uint8Array.of( 0, 0, 0, index === 5 ? 0 : 128 ),
		normalDistance: Uint8Array.of( 0, 0, 0, 32 * ( index + 1 ) ),
	} ) );
	const result = ProbeDepthMoments( 1, faces );
	const check = ( x: number, y: number, depth: number ) => {
		const offset = ( y * 8 + x ) * 2;
		expect( result[offset] ).toBeCloseTo( depth );
		expect( result[offset + 1] ).toBeCloseTo( depth ** 2 );
	};
	check( 4, 4, 160 / 255 );
	check( 7, 4, 32 / 255 );
	check( 4, 0, 128 / 255 );
	check( 7, 7, 1 );
	expect( () => ProbeDepthMoments( 2, faces ) ).toThrow( RangeError );
} );
