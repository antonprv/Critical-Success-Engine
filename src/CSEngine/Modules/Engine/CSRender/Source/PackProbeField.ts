import { DataTexture, DataUtils, HalfFloatType, RGBAFormat } from "three/webgpu";
import type { ProbeField } from "./SampleProbeField.ts";

/** Half-float atlas. Columns hold each probe's SH coefficients, rows stack Z slices. */
export function PackProbeField( field: ProbeField, maxTextureSize: number ): DataTexture {
	const [x, y, z] = field.size;
	const count = field.band === 1 ? 4 : 9;
	const width = x * count;
	const height = y * z;
	if ( field.size.some( size => !Number.isSafeInteger( size ) || size < 1 )
		|| !Number.isSafeInteger( maxTextureSize ) || width > maxTextureSize || height > maxTextureSize
		|| field.probes.length !== x * y * z ) {
		throw new RangeError( "Probe field does not fit the texture dimensions" );
	}
	const data = new Uint16Array( width * height * 4 );
	for ( const [index, probe] of field.probes.entries() ) {
		if ( !probe ) continue;
		if ( probe.length !== count * 3 ) {
			throw new RangeError( "Probe band does not match its field" );
		}
		for ( let coefficient = 0; coefficient < count; coefficient++ ) {
			const offset = ( index * count + coefficient ) * 4;
			for ( let channel = 0; channel < 3; channel++ ) {
				const value = probe[coefficient * 3 + channel]!;
				if ( !Number.isFinite( value ) || Math.abs( value ) > 65504 ) {
					throw new RangeError( "Probe coefficient exceeds finite half-float range" );
				}
				data[offset + channel] = DataUtils.toHalfFloat( value );
			}
			data[offset + 3] = 0x3c00; // Valid probe, encoded as half-float 1.
		}
	}
	const texture = new DataTexture( data, width, height, RGBAFormat, HalfFloatType );
	texture.needsUpdate = true;
	return texture;
}
