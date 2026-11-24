import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType, Vector3, type Texture } from "three/webgpu";
import type { CsModels } from "../../CSRender/Source/CsModels";
import {
	DecodeBakedLightingTextures, ReadBakedLightingManifest,
	type BakedLightingManifest,
} from "./Index.ts";

async function ReadManifest( url: URL, signal: AbortSignal ) {
	const response = await fetch( url, { signal } );
	if ( !response.ok ) {
		throw new Error( `Baked lighting manifest: HTTP ${ response.status }` );
	}
	return ReadBakedLightingManifest( await response.text() );
}

export const Part = {
	async LoadSurface(
		models: CsModels,
		manifestUrl: URL,
		expected: Pick<BakedLightingManifest, "solver" | "quality" | "hashes">,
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
		models: CsModels, manifestUrl: URL,
		expected: Pick<BakedLightingManifest, "solver" | "quality" | "hashes">,
		signal: AbortSignal,
	) {
		const manifest = await ReadManifest( manifestUrl, signal );
		const field = manifest.probeField;
		if ( !field ) throw new Error( "Missing baked probe field" );
		const textures = await DecodeBakedLightingTextures(
			models.Ktx2Decoder, { ...manifest,
				textures: manifest.textures.filter( texture => texture.path === field.path ),
			}, expected, manifestUrl, signal,
		);
		const atlas = textures.get( field.path )! as Texture;
		const [width, height, depth] = field.size;
		if ( !(atlas instanceof DataTexture) || atlas.type !== UnsignedByteType
			|| atlas.format !== RGBAFormat || atlas.image.width !== width * (field.band === 1 ? 4 : 9)
			|| atlas.image.height !== height * depth ) {
			atlas.dispose();
			throw new TypeError( "Invalid baked RGBA8 probe atlas dimensions or format" );
		}
		atlas.minFilter = atlas.magFilter = NearestFilter;
		return { atlas, field: {
			size: field.size, band: field.band, signedRange: field.signedRange,
			origin: new Vector3( ...field.origin ), spacing: new Vector3( ...field.spacing ),
		} };
	},
};
