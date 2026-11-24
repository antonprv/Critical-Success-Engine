import { expect, it } from "vitest";
import { RelightProbeFace } from "../Source/RelightProbeFace.ts";

it(
	"reflects directional irradiance only where the probe sees a lit surface",
	() => {
		const face = {
			albedo: Uint8Array.of(
				255,
				128,
				0,
				255,
				255,
				255,
				255,
				255,
				255,
				255,
				255,
				0,
			),
			normalDistance: Uint8Array.of(
				128,
				128,
				255,
				10,
				128,
				128,
				0,
				20,
				128,
				128,
				255,
				30,
			),
		};
		const result = RelightProbeFace(
			face,
			[0, 0, 2],
			[Math.PI, Math.PI, Math.PI],
		);
		expect( result[0] ).toBeCloseTo( 1, 4 );
		expect( result[1] ).toBeCloseTo( 128 / 255, 4 );
		expect( Array.from( result.subarray( 2 ) ) )
			.toEqual( Array( 7 ).fill( 0 ) );
		expect( () => RelightProbeFace( face, [0, 0, 0], [1, 1, 1] ) )
			.toThrow( RangeError );
	},
);
