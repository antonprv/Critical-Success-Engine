import { expect, it } from "vitest";
import {
	RelightProbeCube,
	RelightProbeFace,
} from "../Source/RelightProbeFace.ts";
import { SampleProbeIrradiance } from "../Source/SampleProbeIrradiance.ts";
import { Vector3 } from "three/webgpu";

it(
	"projects six reflected faces and rejects incomplete or mismatched "
		+ "channels",
	() => {
		const face = {
			albedo: Uint8Array.of( 255, 128, 0, 255 ),
			normalDistance: Uint8Array.of( 128, 128, 255, 0 ),
		};
		const light = [0, 0, 1] as const,
			irradiance = [1, 1, 1] as const;
		const faces = Array.from( { length: 6 }, () => face );
		const coefficients = RelightProbeCube( 1, faces, light, irradiance, 1 );
		const result = SampleProbeIrradiance(
			coefficients,
			new Vector3( 1, 0, 0 ),
			new Vector3(),
		);
		expect( result.x ).toBeCloseTo( 1, 4 );
		expect( result.y ).toBeCloseTo( 128 / 255, 4 );
		expect( result.z ).toBe( 0 );
		expect(
			() => RelightProbeCube( 1, faces.slice( 1 ), light, irradiance, 1 ),
		)
			.toThrow( "Expected six probe faces" );
		expect(
			() => RelightProbeFace(
				{ ...face, normalDistance: Uint8Array.of( 128 ) },
				light,
				irradiance,
			),
		)
			.toThrow( "matching RGBA pixels" );
	},
);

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
