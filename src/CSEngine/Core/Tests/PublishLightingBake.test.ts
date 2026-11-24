import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ReadBakedLightingManifest } from "@cse/baked-lighting";
import { PublishLightingBake } from "../../Modules/Editor/LightBaker/Source/PublishLightingBake.ts";

it( "publishes a complete generation and preserves it when a replacement is rejected", async () => {
	const directory = await mkdtemp( join( tmpdir(), "cse-lighting-" ) );
	try {
		const path = join( directory, "hall.cselight" );
		const bytes = await readFile( new URL(
			"../../Modules/Engine/CSRender/Demo/Assets/2d_uastc.ktx2", import.meta.url,
		) );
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
		expect( await readFile( join( directory, texture!.path ) ) ).toEqual( bytes );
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
		const replacement = await PublishLightingBake( path, {
			...inputs, quality: "Production",
		}, [bytes] );
		expect( ReadBakedLightingManifest( await readFile( path, "utf8" ) ) ).toEqual( replacement );
		expect( replacement.textures ).toEqual( bake.textures );
	} finally {
		await rm( directory, { recursive: true, force: true } );
	}
} );
