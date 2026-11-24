import { expect, it } from "vitest";
import {
	ProjectProbeRadiance,
} from "../Source/ProjectProbeRadiance.ts";

it(
	"integrates a constant radiance over the sphere without directional energy",
	() => {
		const face = Float32Array.from(
			{ length: 8 * 8 * 3 },
			( _, i ) => i % 3 + 1,
		);
		const coefficients = ProjectProbeRadiance(
			8,
			[face, face, face, face, face, face],
			2,
		);

		for ( let channel = 0; channel < 3; channel++ ) {
			expect( coefficients[channel] )
				.toBeCloseTo( Math.sqrt( 4 * Math.PI ) * ( channel + 1 ), 4 );
		}
		for ( const coefficient of coefficients.subarray( 3 ) ) {
			expect( coefficient ).toBeCloseTo( 0, 10 );
		}
	},
);

it(
	"projects each face onto its signed axis and rejects invalid buffer sizes",
	() => {
		for ( const [side, axis] of [3, 3, 1, 1, 2, 2].entries() ) {
			const dark = new Float32Array( 3 );
			const faces = [dark, dark, dark, dark, dark, dark] as [
				Float32Array, Float32Array, Float32Array,
				Float32Array, Float32Array, Float32Array,
			];
			faces[side] = Float32Array.of( 1, 0, 0 );
			const coefficients = ProjectProbeRadiance( 1, faces, 1 );
			expect( coefficients ).toHaveLength( 12 );
			for ( let band = 1; band <= 3; band++ ) {
				const expected = band === axis ? ( side % 2 === 0 ? 1 : -1 )
				* 2
				* Math.PI
				* 0.488603
				/ 3 : 0;
				expect( coefficients[band * 3] ).toBeCloseTo( expected, 10 );
			}
			expect( () => ProjectProbeRadiance( 2, faces, 1 ) )
				.toThrow( RangeError );
		}
	},
);
