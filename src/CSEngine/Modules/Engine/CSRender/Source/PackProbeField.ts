import { DataTexture, DataUtils, HalfFloatType, RGBAFormat, UnsignedByteType } from "three/webgpu";
import type { ProbeField } from "./SampleProbeField.ts";

/**
 * Columns hold each probe's SH coefficients and rows stack Z slices.
 * With signedRange, decode bytes as (RGB - 128) / 127 * (A / 255) * signedRange.
 */
export function PackProbeField( field: ProbeField, maxTextureSize: number, signedRange?: number ): DataTexture {
	const [x, y, z] = field.size;
	const count = field.band === 1 ? 4 : 9;
	const width = x * count;
	const height = y * z;

	if ( field.size.some( size => !Number.isSafeInteger( size ) || size < 1 )
		|| !Number.isSafeInteger( maxTextureSize ) || width > maxTextureSize || height > maxTextureSize
		|| field.probes.length !== x * y * z ) {
		throw new RangeError( "Probe field does not fit the texture dimensions" );
	}
	if ( signedRange !== undefined && ( !Number.isFinite( signedRange ) || signedRange <= 0 ) ) {
		throw new RangeError( "Probe atlas range must be finite and positive" );
	}
	const data = signedRange === undefined
		? new Uint16Array( width * height * 4 ) : new Uint8Array( width * height * 4 );

	for ( const [index, probe] of field.probes.entries() ) {
		if ( !probe ) {
			continue;
		}
		if ( probe.length !== count * 3 ) {
			throw new RangeError( "Probe band does not match its field" );
		}
		for ( let coefficient = 0; coefficient < count; coefficient++ ) {
			const offset = ( index * count + coefficient ) * 4;
			const rgb = [probe[coefficient * 3]!, probe[coefficient * 3 + 1]!, probe[coefficient * 3 + 2]!];
			const limit = signedRange ?? 65504;

			if ( rgb.some( value => !Number.isFinite( value ) || Math.abs( value ) > limit ) ) {
				throw new RangeError( "Probe coefficient exceeds atlas range" );
			}
			if ( signedRange === undefined ) {
				data.set( rgb.map( DataUtils.toHalfFloat ), offset );
				data[offset + 3] = 0x3c00;
			} else {
				// Alpha zero is reserved for invalid probes. Signed RGB is centered at byte 128.
				const multiplier = Math.max( 1, Math.ceil(
					Math.max( ...rgb.map( Math.abs ) ) / signedRange * 255,
				) );
				const scale = multiplier / 255 * signedRange;
				data.set( rgb.map( value => scale === 0 ? 128 : 128 + Math.round( value / scale * 127 ) ), offset );
				data[offset + 3] = multiplier;
			}
		}
	}
	const texture = new DataTexture( data, width, height, RGBAFormat,
		signedRange === undefined ? HalfFloatType : UnsignedByteType );
	texture.needsUpdate = true;
	return texture;
}
