import { SphericalHarmonics3, Vector3 } from "three/webgpu";

/** Evaluates cosine-weighted irradiance from RGB-interleaved L1 or L2 radiance. */
export function SampleProbeIrradiance(
	coefficients: ArrayLike<number>, normal: Vector3, target: Vector3,
): Vector3 {
	if ( coefficients.length !== 12 && coefficients.length !== 27 ) {
		throw new RangeError( "Expected L1 or L2 probe coefficients" );
	}
	const length = Math.hypot( normal.x, normal.y, normal.z );

	if ( length === 0 || !Number.isFinite( length ) ) {
		throw new RangeError( "Expected a finite nonzero surface normal" );
	}

	const harmonics = new SphericalHarmonics3();

	for ( let offset = 0; offset < coefficients.length; offset += 3 ) {
		harmonics.coefficients[offset / 3]!.set(
			coefficients[offset]!, coefficients[offset + 1]!, coefficients[offset + 2]!,
		);
	}
	const direction = normal.clone().divideScalar( length );
	harmonics.getIrradianceAt( direction, target );
	// The truncated projection can ring below zero.
	return target.set( Math.max( 0, target.x ), Math.max( 0, target.y ), Math.max( 0, target.z ) );
}
