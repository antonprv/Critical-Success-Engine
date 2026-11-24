import { PackProbeField } from "../../../Engine/CSRender/Source/PackProbeField.ts";
import type { ProbeField } from "../../../Engine/CSRender/Source/SampleProbeField.ts";
import { EncodeLightingTexture } from "./EncodeLightingTexture.ts";
import { ProbeDepthResolution } from "./ProbeDepthMoments.ts";

/** Encodes GPU bake results for transfer to the host that publishes them. */
export function EncodeProbeBake(
	field: ProbeField, signedRange: number, maxTextureSize: number,
	moments?: readonly (Float32Array | undefined)[],
): Uint8Array[] {
	const atlas = PackProbeField( field, maxTextureSize, signedRange );
	try {
		const { width, height, data } = atlas.image;
		if ( !(data instanceof Uint8Array) ) {
			throw new TypeError( "Expected a signed RGBA8 probe atlas" );
		}
		const textures = [EncodeLightingTexture( width, height, data )];
		if ( moments ) textures.push( EncodeDepthAtlas( field, moments, maxTextureSize ) );
		return textures;
	} finally {
		atlas.dispose();
	}
}

function EncodeDepthAtlas(
	field: ProbeField, moments: readonly (Float32Array | undefined)[], limit: number,
): Uint8Array {
	const [x, y, z] = field.size;
	const tile = ProbeDepthResolution;
	const width = x * tile, height = y * z * tile;
	if ( field.band !== 2 || width > limit || height > limit || moments.length !== field.probes.length ) {
		throw new RangeError( "Invalid probe depth atlas layout" );
	}
	const bytes = new Uint8Array( width * height * 4 );
	for ( const [index, probe] of moments.entries() ) {
		if ( !probe && !field.probes[index] ) continue;
		if ( !probe || !field.probes[index] || probe.length !== tile * tile * 2 ) {
			throw new RangeError( "Invalid probe depth tile" );
		}
		for ( let texel = 0; texel < tile * tile; texel++ ) {
			const column = index % x * tile + texel % tile;
			const row = Math.floor( index / x ) * tile + Math.floor( texel / tile );
			const offset = (row * width + column) * 4;
			for ( let moment = 0; moment < 2; moment++ ) {
				const value = probe[texel * 2 + moment]!;
				if ( !Number.isFinite( value ) || value < 0 || value > 1 ) {
					throw new RangeError( "Invalid normalized probe depth moment" );
				}
				const encoded = Math.round( value * 65535 );
				bytes[offset + moment * 2] = encoded >>> 8;
				bytes[offset + moment * 2 + 1] = encoded & 255;
			}
		}
	}
	return EncodeLightingTexture( width, height, bytes );
}
