import { Part } from "../../Modules/Engine/BakedLighting/Source/RenderPart.ts";
import { PublishProbeBake } from "../../Modules/Editor/LightBaker/Source/PublishProbeBake.ts";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DataTexture, LinearSRGBColorSpace } from "three/webgpu";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { EncodeLightingTexture } from "../../Modules/Editor/LightBaker/Source/EncodeLightingTexture.ts";
import { ReadBakedLightingManifest } from "@cse/baked-lighting";
import { PublishLightingBake } from "../../Modules/Editor/LightBaker/Source/PublishLightingBake.ts";

it( "publishes a complete generation and preserves it when a replacement is rejected", async () => {
	const directory = await mkdtemp( join( tmpdir(), "cse-lighting-" ) );
	try {
		const path = join( directory, "hall.cselight" );
		const pixels = Uint8Array.of( 9, 27, 81, 255, 81, 27, 9, 128 );
		const bytes = Buffer.from( EncodeLightingTexture( 2, 1, pixels ) );
		const hash = "a".repeat( 64 );
		const inputs = {
			quality: "Preview", solver: "raster-1", coverage: 1,
			hashes: { geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash },
		} as const;
		const bake = await PublishLightingBake( path, inputs, [bytes] );
		const manifest = await readFile( path, "utf8" );
		expect( ReadBakedLightingManifest( manifest ) ).toEqual( bake );
		const [texture] = bake.textures;
		expect( texture!.hash ).toBe( createHash( "sha256" ).update( bytes ).digest( "hex" ) );
		const payload = await readFile( join( directory, texture!.path ) );
		expect( payload ).toEqual( bytes );
		const loader = new KTX2Loader().detectSupport( {
			isWebGPURenderer: true, hasFeature: () => false,
		} as never );
		try {
			const decoded = await new Promise<DataTexture>( ( resolve, reject ) => {
				loader.parse( Uint8Array.from( payload ).buffer, value => {
					if ( value instanceof DataTexture ) resolve( value );
					else reject( new Error( "Expected an uncompressed texture" ) );
				}, reject );
			} );
			expect( decoded.image ).toMatchObject( { width: 2, height: 1, data: pixels } );
			expect( decoded.colorSpace ).toBe( LinearSRGBColorSpace );
			decoded.dispose();
		} finally {
			loader.dispose();
		}
		await expect( PublishLightingBake(
			path, { ...inputs, coverage: 0.5 }, [bytes],
		) ).rejects.toThrow( "full coverage" );
		await expect( PublishLightingBake(
			path, inputs, [bytes.subarray( 0, 12 )],
		) ).rejects.toThrow( "KTX2" );
		await expect( PublishLightingBake(
			path, inputs, [bytes], AbortSignal.abort(),
		) ).rejects.toHaveProperty( "name", "AbortError" );
		expect( await readFile( path, "utf8" ) ).toBe( manifest );
		const probeField = {
			textureIndex: 0, size: [1, 1, 1], band: 1,
			origin: [0, 0, 0], spacing: [1, 1, 1], signedRange: 2,
		} as const;
		await expect( PublishLightingBake( path, { ...inputs, probeField }, [bytes] ) )
			.rejects.toThrow( "grid dimensions" );
		expect( await readFile( path, "utf8" ) ).toBe( manifest );
		const atlasPixels = Uint8Array.of( 1, 128, 255, 255, 128, 128, 128, 1,
			128, 128, 128, 1, 128, 128, 128, 1 );
		const atlas = EncodeLightingTexture( 4, 1, atlasPixels );
		const published = await PublishProbeBake( path, inputs, {
			size: [1, 1, 1], band: 1,
			probes: [Float32Array.of( -2, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0 )],
		}, { origin: [0, 0, 0], spacing: [1, 1, 1], signedRange: 2 }, 4 );
		expect( ReadBakedLightingManifest( await readFile( path, "utf8" ) ).probeField )
			.toEqual( published.probeField );
		expect( published.probeField?.path ).toBe( published.textures[0]?.path );
		expect( await readFile( join( directory, published.probeField!.path ) ) ).toEqual( Buffer.from( atlas ) );
		const url = new URL( "https://game.example/map.cselight" );
		const probeLoader = new KTX2Loader().detectSupport( {
			isWebGPURenderer: true, hasFeature: () => false,
		} as never );
		vi.stubGlobal( "fetch", async ( request: URL ) => new Response(
			request.href === url.href
				? await readFile( path, "utf8" )
				: Uint8Array.from( await readFile( join( directory, published.probeField!.path ) ) ),
		) );
		try {
			const loaded = await Part.LoadProbeField(
				{ Ktx2Decoder: probeLoader } as Parameters<typeof Part.LoadProbeField>[0],
				url, inputs, new AbortController().signal,
			);
			try {
				expect( loaded.atlas.image ).toMatchObject( { width: 4, height: 1, data: atlasPixels } );
				expect( loaded.field.signedRange ).toBe( 2 );
			} finally {
				loaded.atlas.dispose();
			}
		} finally {
			vi.unstubAllGlobals();
			probeLoader.dispose();
		}
		const replacement = await PublishLightingBake( path, {
			...inputs, quality: "Production",
		}, [bytes] );
		expect( ReadBakedLightingManifest( await readFile( path, "utf8" ) ) ).toEqual( replacement );
		expect( replacement.textures ).toEqual( bake.textures );
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
} );

it( "rejects invalid raster dimensions and byte count", () => {
	const pixels = Uint8Array.of( 1, 2, 3, 4 );
	expect( () => EncodeLightingTexture( 0, 1, pixels ) ).toThrow( RangeError );
	expect( () => EncodeLightingTexture( 2, 1, pixels ) ).toThrow( RangeError );
} );
