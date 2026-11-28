import { IsCurrentLighting, type FBakedLightingManifest } from "./Index.ts";

const Ktx2Identifier = [
	0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
];

/** Returns a complete set of verified payloads, ready for the KTX2 decoder. */
export async function LoadBakedLightingTextures(
	manifest: FBakedLightingManifest,
	expected: Pick<FBakedLightingManifest, "solver" | "quality" | "hashes">,
	manifestUrl: URL,
	signal?: AbortSignal,
): Promise<ReadonlyMap<string, ArrayBuffer>> {
	signal?.throwIfAborted();
	if ( !IsCurrentLighting( manifest, expected ) ) {
		throw new Error( "Baked lighting is incomplete or stale" );
	}
	const textures = new Map<string, ArrayBuffer>();

	for ( const { path, hash } of manifest.textures ) {
		const response = await fetch(
			new URL( path, manifestUrl ), signal ? { signal } : undefined,
		);
		if ( !response.ok ) {
			throw new Error( `Baked lighting texture "${ path }": HTTP ${ response.status }` );
		}
		const bytes = await response.arrayBuffer();
		const header = new Uint8Array( bytes );
		if ( !Ktx2Identifier.every( ( byte, i ) => header[i] === byte ) ) {
			throw new Error( `Invalid KTX2 identifier in "${ path }"` );
		}
		const digest = new Uint8Array( await crypto.subtle.digest( "SHA-256", bytes ) );
		const actual = Array.from( digest, b => b.toString( 16 ).padStart( 2, "0" ) ).join( "" );
		signal?.throwIfAborted();
		if ( actual !== hash ) {
			throw new Error( `Baked lighting texture hash mismatch in "${ path }"` );
		}
		textures.set( path, bytes );
	}
	return textures;
}
