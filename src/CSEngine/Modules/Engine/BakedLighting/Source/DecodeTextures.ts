import { LoadBakedLightingTextures } from "./LoadTextures.ts";
import type { FBakedLightingManifest } from "./Index.ts";

interface DisposableTexture {
	dispose(): void;
}

/** Use the renderer's configured KTX2Loader, including its backend fallback. */
export async function DecodeBakedLightingTextures<T extends DisposableTexture>(
	loader: {
		parse( bytes: ArrayBuffer, ready: ( texture: T ) => void,
			failed: ( error: unknown ) => void ): unknown;
	},
	manifest: FBakedLightingManifest,
	expected: Pick<FBakedLightingManifest, "solver" | "quality" | "hashes">,
	manifestUrl: URL,
	signal?: AbortSignal,
): Promise<ReadonlyMap<string, T>> {
	const payloads = await LoadBakedLightingTextures(
		manifest, expected, manifestUrl, signal,
	);
	const textures = new Map<string, T>();
	try {
		for ( const [path, bytes] of payloads ) {
			signal?.throwIfAborted();
			const texture = await new Promise<T>( ( resolve, reject ) => {
				loader.parse( bytes, resolve, reject );
			} );
			textures.set( path, texture );
			signal?.throwIfAborted();
		}
		return textures;
	} catch ( error ) {
		for ( const texture of textures.values() ) {
			texture.dispose();
		}
		throw error;
	}
}
