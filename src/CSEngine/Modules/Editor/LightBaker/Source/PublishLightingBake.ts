import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import {
	ReadBakedLightingManifest, type BakedLightingManifest, type BakedProbeField,
} from "../../../Engine/BakedLighting/Source/Index.ts";

const Ktx2Identifier = Buffer.from( "ab4b5458203230bb0d0a1a0a", "hex" );

async function PublishFile( path: string, bytes: Uint8Array | string, signal?: AbortSignal ) {
	const temporary = path + "." + randomUUID() + ".tmp";
	try {
		await writeFile( temporary, bytes, { flag: "wx", signal } );
		signal?.throwIfAborted();
		await rename( temporary, path );
	} finally {
		await rm( temporary, { force: true } );
	}
}

/** Publishes encoded output from a completed bake. The manifest is the commit point. */
export async function PublishLightingBake(
	manifestPath: string,
	inputs: Pick<BakedLightingManifest, "solver" | "quality" | "hashes" | "coverage"> & {
		probeField?: Omit<BakedProbeField, "path" | "depth"> & {
			textureIndex: number;
			depth?: { textureIndex: number; far: number; };
		};
	},
	encodedTextures: readonly Uint8Array[],
	signal?: AbortSignal,
): Promise<BakedLightingManifest> {
	signal?.throwIfAborted();
	if ( extname( manifestPath ) !== ".cselight" ) {
		throw new TypeError( "Expected a .cselight output path" );
	}
	const payloads = encodedTextures.map( ( encoded, index ) => {
		const bytes = Buffer.from( encoded );
		if ( bytes.length < 80 || !bytes.subarray( 0, 12 ).equals( Ktx2Identifier ) ) {
			throw new TypeError( "Expected an encoded KTX2 lighting texture" );
		}
		const hash = createHash( "sha256" ).update( bytes ).digest( "hex" );
		const path = `lighting-${ index }-${ hash }.ktx2`;
		return { path, hash, bytes };
	} );
	const textures = payloads.map( ( { path, hash } ) => ( { path, hash } ) );
	const { probeField, ...metadata } = inputs;
	let field: BakedProbeField | undefined;
	if ( probeField ) {
		const { textureIndex, depth: visibility, ...grid } = probeField;
		const atlas = Number.isInteger( textureIndex ) ? payloads[textureIndex] : undefined;
		const [width, height, depth] = grid.size;
		// KTX2 header stores VkFormat, pixel width and pixel height at these offsets.
		if ( !atlas || atlas.bytes.readUInt32LE( 12 ) !== 37
			|| atlas.bytes.readUInt32LE( 20 ) !== width * (grid.band === 1 ? 4 : 9)
			|| atlas.bytes.readUInt32LE( 24 ) !== height * depth ) {
			throw new TypeError( "Expected an RGBA8 probe atlas matching the grid dimensions" );
		}
		const depthAtlas = visibility && Number.isInteger( visibility.textureIndex )
			? payloads[visibility.textureIndex] : undefined;
		if ( visibility && (!depthAtlas || depthAtlas.bytes.readUInt32LE( 12 ) !== 37
			|| depthAtlas.bytes.readUInt32LE( 20 ) !== width * 8
			|| depthAtlas.bytes.readUInt32LE( 24 ) !== height * depth * 8) ) {
			throw new TypeError( "Expected an RGBA8 depth atlas matching the grid dimensions" );
		}
		field = { ...grid, path: atlas.path, ...(visibility && depthAtlas && {
			depth: { path: depthAtlas.path, far: visibility.far },
		}) };
	}
	const text = JSON.stringify( { ...metadata, version: 1, complete: true, textures, probeField: field } );
	const manifest = ReadBakedLightingManifest( text );
	const directory = dirname( manifestPath );
	await mkdir( directory, { recursive: true } );
	for ( const { path, bytes } of payloads ) {
		await PublishFile( join( directory, path ), bytes, signal );
	}
	await PublishFile( manifestPath, text, signal );
	return manifest;
}
