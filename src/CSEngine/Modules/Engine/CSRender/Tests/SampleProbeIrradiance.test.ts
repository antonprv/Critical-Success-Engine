import { Vector3 } from "three/webgpu";
import { expect, it } from "vitest";
import { ProjectProbeRadiance } from "../Source/ProjectProbeRadiance.ts";
import { SampleProbeIrradiance } from "../Source/SampleProbeIrradiance.ts";

it( "returns pi times constant radiance for both SH bands", () => {
	const face = Float32Array.of( 1, 2, 3 );

	for ( const band of [1, 2] as const ) {
		const coefficients = ProjectProbeRadiance(
			1,
			[face, face, face, face, face, face],
			band,
		);
		const normal = new Vector3( 0, 2, 0 );
		const result = SampleProbeIrradiance(
			coefficients,
			normal,
			new Vector3(),
		);
		expect( result.x ).toBeCloseTo( Math.PI, 4 );
		expect( result.y ).toBeCloseTo( 2 * Math.PI, 4 );
		expect( result.z ).toBeCloseTo( 3 * Math.PI, 4 );
		expect( normal.y ).toBe( 2 );
	}
} );

it( "responds to normal direction and clamps negative ringing", () => {
	const coefficients = new Float64Array( 12 );
	coefficients[9] = 1;
	const target = new Vector3();
	expect(
		SampleProbeIrradiance( coefficients, new Vector3( 1, 0, 0 ), target ).x,
	)
		.toBeCloseTo( 1.023327, 5 );
	expect(
		SampleProbeIrradiance(
			coefficients,
			new Vector3( -1, 0, 0 ),
			target,
		).x,
	).toBe( 0 );
	expect( () => SampleProbeIrradiance( coefficients, new Vector3(), target ) )
		.toThrow( RangeError );
	expect(
		() => SampleProbeIrradiance(
			[1, 2, 3],
			new Vector3( 1, 0, 0 ),
			target,
		),
	)
		.toThrow( "Expected L1 or L2 probe coefficients" );
} );
