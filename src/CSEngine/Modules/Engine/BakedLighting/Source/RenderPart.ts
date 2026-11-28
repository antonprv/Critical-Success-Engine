import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType, Vector3, type Texture } from "three/webgpu";
import type { CsModels } from "../../CSRender/Source/CsModels";
import {
	DecodeBakedLightingTextures, ReadBakedLightingManifest,
	type FBakedLightingManifest,
} from "./Index.ts";

async function ReadManifest( url: URL, signal: AbortSignal ) {
	const response = await fetch( url, { signal } );
	if ( !response.ok ) {
		throw new Error( `Baked lighting manifest: HTTP ${ response.status }` );
	}
	return ReadBakedLightingManifest( await response.text() );
}

function ProbeAtlas( atlas: Texture, width: number, height: number ): DataTexture {
	if ( !(atlas instanceof DataTexture) || atlas.type !== UnsignedByteType
		|| atlas.format !== RGBAFormat || atlas.image.width !== width || atlas.image.height !== height ) {
		throw new TypeError( "Invalid baked RGBA8 probe atlas dimensions or format" );
	}
	atlas.minFilter = atlas.magFilter = NearestFilter;
	return atlas;
}

export const Part = {
	async LoadSurface(
		models: CsModels,
		manifestUrl: URL,
		expected: Pick<FBakedLightingManifest, "solver" | "quality" | "hashes">,
		path: string,
		signal: AbortSignal,
	) {
		const manifest = await ReadManifest( manifestUrl, signal );
		if ( !manifest.textures.some( texture => texture.path === path ) ) {
			throw new Error( `Missing baked lightmap "${ path }"` );
		}
		const textures = await DecodeBakedLightingTextures(
			models.Ktx2Decoder, { ...manifest,
				textures: manifest.textures.filter( texture => texture.path === path ),
			}, expected, manifestUrl, signal,
		);
		const texture = textures.get( path )!;
		texture.channel = 1;
		return texture;
	},
	async LoadProbeField(
		models: Pick<CsModels, "Ktx2Decoder">, manifestUrl: URL,
		expected: Pick<FBakedLightingManifest, "solver" | "quality" | "hashes">,
		signal: AbortSignal,
	) {
		const manifest = await ReadManifest( manifestUrl, signal );
		const field = manifest.probeField;
		if ( !field ) throw new Error( "Missing baked probe field" );
		const textures = await DecodeBakedLightingTextures(
			models.Ktx2Decoder, { ...manifest,
				textures: manifest.textures.filter( texture => texture.path === field.path || texture.path === field.depth?.path ),
			}, expected, manifestUrl, signal,
		);
		const [width, height, depth] = field.size;
		try {
			const atlas = ProbeAtlas( textures.get( field.path )!,
				width * (field.band === 1 ? 4 : 9), height * depth );
			const visibility = field.depth && {
				atlas: ProbeAtlas( textures.get( field.depth.path )!, width * 8, height * depth * 8 ),
				far: field.depth.far,
			};
			return { atlas, field: {
				size: field.size, band: field.band, signedRange: field.signedRange,
				origin: new Vector3( ...field.origin ), spacing: new Vector3( ...field.spacing ),
				...(visibility && { visibility }),
			} };
		} catch ( error ) {
			for ( const texture of textures.values() ) texture.dispose();
			throw error;
		}
	},
};
