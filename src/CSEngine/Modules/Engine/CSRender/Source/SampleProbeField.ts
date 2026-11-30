import type { Vector3 } from "three/webgpu";
import { SampleProbeIrradiance } from "./SampleProbeIrradiance.ts";

export interface ProbeField {
	readonly size: readonly [number, number, number];
	readonly band: 1 | 2;
	/** X varies fastest. An absent entry denotes an invalid probe. */
	readonly probes: readonly ( ArrayLike<number> | undefined )[];
}

/** Samples a regular grid at a position expressed in probe-cell coordinates. */
export function SampleProbeField(
	field: ProbeField, position: Vector3, normal: Vector3, target: Vector3,
): Vector3 {
	const [width, height, depth] = field.size;

	if ( field.size.some( size => !Number.isSafeInteger( size ) || size < 1 )
		|| field.probes.length !== width * height * depth ) {
		throw new RangeError( "Invalid probe field dimensions" );
	}
	const point = position.toArray();

	if ( point.some( ( value, axis ) => (
		!Number.isFinite( value ) || value < 0 || value > field.size[axis]! - 1
	) ) ) {
		return target.set( 0, 0, 0 );
	}
	const [x, y, z] = point;
	const ix = Math.floor( x ),
		iy = Math.floor( y ),
		iz = Math.floor( z );
	const fx = x - ix,
		fy = y - iy,
		fz = z - iz;
	const coefficients = new Float64Array( field.band === 1 ? 12 : 27 );
	let weightSum = 0;

	for ( let dz = 0; dz <= 1; dz++ ) {
		for ( let dy = 0; dy <= 1; dy++ ) {
			for ( let dx = 0; dx <= 1; dx++ ) {
				const weight = ( dx ? fx : 1 - fx ) * ( dy ? fy : 1 - fy ) * ( dz ? fz : 1 - fz );

				if ( weight === 0 ) {
					continue;
				}
				const probe = field.probes[ix + dx + width * ( iy + dy + height * ( iz + dz ) )];

				if ( !probe ) {
					continue;
				}
				if ( probe.length !== coefficients.length ) {
					throw new RangeError( "Probe band does not match its field" );
				}
				for ( let i = 0; i < coefficients.length; i++ ) {
					coefficients[i] = coefficients[i]! + probe[i]! * weight;
				}
				weightSum += weight;
			}
		}
	}
	if ( weightSum === 0 ) {
		return target.set( 0, 0, 0 );
	}
	for ( let i = 0; i < coefficients.length; i++ ) {
		coefficients[i] = coefficients[i]! / weightSum;
	}
	return SampleProbeIrradiance( coefficients, normal, target );
}
