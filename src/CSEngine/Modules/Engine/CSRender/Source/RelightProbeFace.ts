import { ProjectProbeRadiance } from "./ProjectProbeRadiance.ts";

type Rgb = readonly [number, number, number];

type ProbeFace = { readonly albedo: Uint8Array; readonly normalDistance: Uint8Array; };

/** Diffuse outgoing radiance from an unoccluded directional light. */
export function RelightProbeFace(
	face: ProbeFace,
	towardLight: Rgb,
	irradiance: Rgb,
): Float32Array {
	const { albedo, normalDistance } = face;

	if ( albedo.length % 4 !== 0 || albedo.length !== normalDistance.length ) {
		throw new RangeError( "Probe face channels must contain matching RGBA pixels" );
	}
	const directionLength = Math.hypot( ...towardLight );

	if ( !Number.isFinite( directionLength ) || directionLength === 0
		|| irradiance.some( channel => !Number.isFinite( channel ) || channel < 0 ) ) {
		throw new RangeError( "Invalid directional probe light" );
	}

	const radiance = new Float32Array( albedo.length / 4 * 3 );

	for ( let pixel = 0; pixel < albedo.length; pixel += 4 ) {
		const coverage = albedo[pixel + 3]! / 255;

		if ( coverage === 0 ) {
			continue;
		}

		const x = normalDistance[pixel]! * 2 - 255;
		const y = normalDistance[pixel + 1]! * 2 - 255;
		const z = normalDistance[pixel + 2]! * 2 - 255;
		const dot = x * towardLight[0] + y * towardLight[1] + z * towardLight[2];
		const cosine = Math.max( 0, dot / ( Math.hypot( x, y, z ) * directionLength ) );
		const diffuse = coverage * cosine / ( Math.PI * 255 );
		const output = pixel / 4 * 3;

		for ( let channel = 0; channel < 3; channel++ ) {
			radiance[output + channel] = albedo[pixel + channel]! * irradiance[channel]! * diffuse;
		}
	}
	return radiance;
}

/** Projects reflected radiance from a captured cube in +X, -X, +Y, -Y, +Z, -Z order. */
export function RelightProbeCube(
	size: number,
	faces: readonly ProbeFace[],
	towardLight: Rgb,
	irradiance: Rgb,
	band: 1 | 2,
): Float64Array {
	const [positiveX, negativeX, positiveY, negativeY, positiveZ, negativeZ] = faces;

	if ( faces.length !== 6 || !positiveX || !negativeX || !positiveY
		|| !negativeY || !positiveZ || !negativeZ ) {
		throw new RangeError( "Expected six probe faces" );
	}
	return ProjectProbeRadiance( size, [
		RelightProbeFace( positiveX, towardLight, irradiance ),
		RelightProbeFace( negativeX, towardLight, irradiance ),
		RelightProbeFace( positiveY, towardLight, irradiance ),
		RelightProbeFace( negativeY, towardLight, irradiance ),
		RelightProbeFace( positiveZ, towardLight, irradiance ),
		RelightProbeFace( negativeZ, towardLight, irradiance ),
	], band );
}
