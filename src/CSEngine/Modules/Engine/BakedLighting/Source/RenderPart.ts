import type { CsModels } from "../../CSRender/Source/CsModels";
import {
	DecodeBakedLightingTextures, ReadBakedLightingManifest,
	type BakedLightingManifest,
} from "./Index.ts";

export const Part = {
	async LoadSurface(
		models: CsModels,
		manifestUrl: URL,
		expected: Pick<BakedLightingManifest, "solver" | "quality" | "hashes">,
		path: string,
		signal: AbortSignal,
	) {
		const response = await fetch( manifestUrl, { signal } );
		if ( !response.ok ) {
			throw new Error( `Baked lighting manifest: HTTP ${ response.status }` );
		}
		const manifest = ReadBakedLightingManifest( await response.text() );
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
};
