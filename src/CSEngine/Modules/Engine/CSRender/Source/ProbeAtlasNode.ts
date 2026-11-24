import { texture, vec2, vec4 } from "three/tsl";
import type { DataTexture } from "three/webgpu";

/** Reads a coefficient texel at its center, returning signed RGB and binary validity. */
export function ProbeAtlasNode(
	atlas: DataTexture, column: number, row: number, signedRange?: number,
) {
	const { width, height } = atlas.image;
	const texel = texture( atlas, vec2( (column + 0.5) / width, (row + 0.5) / height ) );
	if ( signedRange === undefined ) return texel;
	const coefficient = texel.rgb.mul( 255 ).sub( 128 ).div( 127 )
		.mul( texel.a ).mul( signedRange );
	return vec4( coefficient, texel.a.greaterThan( 0 ).select( 1, 0 ) );
}
