import { DataTexture, NearestFilter } from "three/webgpu";
import { IsCurrentLighting, ReadBakedLightingManifest } from "@cse/baked-lighting";
import { DecodeBakedLightingTextures, LoadBakedLightingTextures } from "@cse/baked-lighting";
import { createHash } from "node:crypto";
import { ApplyCompiledMapLightmap } from "@cse/baked-lighting";
import { expect, it, vi } from "vitest";
import { Part } from "../../Modules/Engine/BakedLighting/Source/RenderPart";
import type { CsModels } from "@cse/render";

it( "requires secondary UVs before binding a compiled map lightmap", () => {
	const texture = { channel: 0 };
	const textures = new Map( [["atlas.ktx2", texture]] );
	const material = { lightMap: null as typeof texture | null,
		lightMapIntensity: 0, needsUpdate: false };
	expect( () => ApplyCompiledMapLightmap(
		{ hasAttribute: () => false }, material, textures, "atlas.ktx2",
	) ).toThrow( "uv1" );
	expect( material.lightMap ).toBeNull();
	ApplyCompiledMapLightmap(
		{ hasAttribute: name => name === "uv1" }, material, textures, "atlas.ktx2",
	);
	expect( material.lightMap ).toBe( texture );
	expect( texture.channel ).toBe( 1 );
	expect( material.needsUpdate ).toBe( true );
} );

const hash = "a".repeat( 64 );
const source = {
	version: 1, solver: "raster-1", quality: "Production", coverage: 1,
	complete: true, hashes: {
		geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash,
	},
	textures: [{ path: "hall/probes.ktx2", hash }],
} as const;

it( "loads only the requested surface and selects the second UV channel", async () => {
	const bytes = Uint8Array.of(
		0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10,
	);
	const digest = createHash( "sha256" ).update( bytes )
		.digest( "hex" );
	const request = vi.fn()
		.mockResolvedValueOnce( new Response( JSON.stringify( {
			...source, textures: [...source.textures, { path: "chosen.ktx2", hash: digest }],
		} ) ) )
		.mockResolvedValueOnce( new Response( bytes ) );
	const texture = { channel: 0 };
	const models = { Ktx2Decoder: {
		parse: ( _: ArrayBuffer, ready: ( value: typeof texture ) => void ) => ready( texture ),
	} } as unknown as CsModels;
	vi.stubGlobal( "fetch", request );
	try {
		const url = new URL( "https://game.example/maps/level.cselight" );
		expect( await Part.LoadSurface(
			models, url, source, "chosen.ktx2", new AbortController().signal,
		) ).toBe( texture );
		expect( texture.channel ).toBe( 1 );
		expect( request.mock.calls.map( ( [url] ) => String( url ) ) ).toEqual( [
			url.href, new URL( "chosen.ktx2", url ).href,
		] );
	} finally {
		vi.unstubAllGlobals();
	}
} );

it( "fetches relative payloads and rejects corrupted bytes before returning", async () => {
	const bytes = Uint8Array.of(
		0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10, 1,
	);
	const manifest = ReadBakedLightingManifest( JSON.stringify( {
		...source, textures: [{
			path: "hall/probes.ktx2",
			hash: createHash( "sha256" ).update( bytes )
				.digest( "hex" ),
		}],
	} ) );
	const fetchTexture = vi.fn( () => new Response( bytes ) );
	vi.stubGlobal( "fetch", fetchTexture );
	const url = new URL( "https://game.example/maps/bake.cselight" );

	try {
		await expect( LoadBakedLightingTextures( manifest, {
			...source, quality: "Test",
		}, url ) ).rejects.toThrow( "stale" );
		expect( fetchTexture ).not.toHaveBeenCalled();
		const loaded = await LoadBakedLightingTextures( manifest, source, url );
		expect( new Uint8Array( loaded.get( "hall/probes.ktx2" )! ) ).toEqual( bytes );
		expect( fetchTexture ).toHaveBeenCalledWith(
			new URL( "hall/probes.ktx2", url ), undefined,
		);
		const texture = { dispose: vi.fn() };
		const controller = new AbortController();
		const loader = {
			parse( input: ArrayBuffer, ready: ( value: typeof texture ) => void ) {
				expect( new Uint8Array( input ) ).toEqual( bytes );
				controller.abort();
				ready( texture );
			},
		};
		await expect( DecodeBakedLightingTextures(
			loader, manifest, source, url, controller.signal,
		) ).rejects.toHaveProperty( "name", "AbortError" );
		expect( texture.dispose ).toHaveBeenCalledTimes( 1 );
		bytes[12] = 2;
		await expect( LoadBakedLightingTextures( manifest, source, url ) )
			.rejects.toThrow( "hash mismatch" );
	} finally {
		vi.unstubAllGlobals();
	}
} );

it( "rejects stale inputs and mismatched quality", () => {
	const bake = ReadBakedLightingManifest( JSON.stringify( source ) );
	expect( IsCurrentLighting( bake, source ) ).toBe( true );
	expect( IsCurrentLighting( bake, { ...source, quality: "Preview" } ) )
		.toBe( false );
	expect( IsCurrentLighting( bake, {
		...source, hashes: { ...source.hashes, geometry: "b".repeat( 64 ) },
	} ) ).toBe( false );
} );

it( "rejects incomplete publication and paths outside the bake directory", () => {
	const read = ( patch: object ) => ReadBakedLightingManifest(
		JSON.stringify( { ...source, ...patch } ),
	);
	expect( () => read( { coverage: 0.5 } ) ).toThrow( "full coverage" );
	expect( () => read( { textures: [{ path: "../probes.ktx2", hash }] } ) )
		.toThrow( "texture path" );
	expect( IsCurrentLighting( read( { complete: false } ), source ) )
		.toBe( false );
} );


it( "reads a probe field referencing a declared atlas and rejects invalid metadata", () => {
	const probeField = {
		path: "hall/probes.ktx2", size: [2, 3, 4], origin: [-1, 0, 1],
		spacing: [1, 2, 3], band: 2, signedRange: 8,
	};
	const read = ( field: unknown ) => ReadBakedLightingManifest(
		JSON.stringify( { ...source, probeField: field } ),
	);
	expect( read( probeField ).probeField ).toEqual( probeField );
	expect( read( undefined ).probeField ).toBeUndefined();
	expect( () => read( { ...probeField, path: "unlisted.ktx2" } ) ).toThrow( "atlas" );
	expect( () => read( { ...probeField, spacing: [1, 0, 1] } ) ).toThrow( "vector" );
} );


it( "loads the declared probe atlas and rejects mismatched decoded dimensions", async () => {
	const path = "hall/probes.ktx2";
	const depthPath = "hall/depth.ktx2";
	const bytes = Uint8Array.of( 0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10 );
	const manifest = JSON.stringify( {
		...source, textures: [path, depthPath].map( path => ( { path, hash: createHash( "sha256" ).update( bytes )
			.digest( "hex" ) } ) ),
		probeField: { path, size: [1, 1, 1], origin: [0, 1, 2], spacing: [1, 2, 3], band: 2, signedRange: 4, depth: { path: depthPath, far: 8 } },
	} );
	const url = new URL( "https://game.example/bake.cselight" );
	vi.stubGlobal( "fetch", async ( request: URL ) => new Response( request.href === url.href ? manifest : bytes ) );
	const texture = new DataTexture( new Uint8Array( 36 ), 9, 1 );
	let depth = new DataTexture( new Uint8Array( 256 ), 8, 8 );
	let decoded = 0;
	const models = { Ktx2Decoder: {
		parse: ( _: ArrayBuffer, ready: ( value: DataTexture ) => void ) => ready( decoded++ % 2 === 0 ? texture : depth ),
	} } as unknown as CsModels;

	try {
		const result = await Part.LoadProbeField( models, url, source, new AbortController().signal );
		expect( result.atlas ).toBe( texture );
		expect( result.field.spacing.toArray() ).toEqual( [1, 2, 3] );
		expect( result.atlas.minFilter ).toBe( NearestFilter );
		expect( result.field.visibility ).toEqual( { atlas: depth, far: 8 } );
		depth.dispose();
		depth = new DataTexture( new Uint8Array( 4 ), 1, 1 );
		const disposeDepth = vi.spyOn( depth, "dispose" );
		const dispose = vi.spyOn( texture, "dispose" );
		await expect( Part.LoadProbeField( models, url, source, new AbortController().signal ) )
			.rejects.toThrow( "atlas dimensions" );
		expect( dispose ).toHaveBeenCalledOnce();
		expect( disposeDepth ).toHaveBeenCalledOnce();
	} finally {
		vi.unstubAllGlobals();
	}
} );
