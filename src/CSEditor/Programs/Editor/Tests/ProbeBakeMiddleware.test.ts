/** @vitest-environment node */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { EncodeLightingTexture } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/EncodeLightingTexture.ts";
import { SubmitProjectProbeBake } from "../Source/BakeProjectProbes.ts";
import { ProbeBakeMiddleware } from "../Source/ProbeBakeMiddleware.ts";

it( "publishes a probe bake received over HTTP and rejects malformed textures", async () => {
	const root = await mkdtemp( join( tmpdir(), "cse-probe-http-" ) );
	const server = createServer( ProbeBakeMiddleware( root ) );
	try {
		await new Promise<void>( resolve => server.listen( 0, "127.0.0.1", resolve ) );
		const address = server.address();
		if ( !address || typeof address === "string" ) throw new Error( "Missing test server address" );
		const url = new URL( "http://127.0.0.1:" + address.port );
		const hash = "a".repeat( 64 );
		const metadata = {
			solver: "test", coverage: 1, quality: "Preview" as const,
			hashes: { geometry: hash, materials: hash, lights: hash, uv: hash, settings: hash },
			probeField: {
				textureIndex: 0, size: [1, 1, 1], origin: [0, 0, 0],
				spacing: [1, 1, 1], band: 1, signedRange: 2,
			} satisfies Parameters<typeof SubmitProjectProbeBake>[2]["probeField"],
		};
		const post = ( encoded: string ) => fetch( url, {
			method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify( { map: "Content/hall.cselevelbin", metadata, textures: [encoded] } ),
		} );
		const bytes = EncodeLightingTexture( 4, 1, new Uint8Array( 16 ) );
		const assets = { probeField: metadata.probeField, textures: [bytes] };
		const controller = new AbortController();
		const manifest = await SubmitProjectProbeBake(
			"Content/hall.cselevelbin", metadata, assets, controller.signal, url,
		);
		expect( await readFile( join( root, "Content", manifest.textures[0]!.path ) ) )
			.toEqual( Buffer.from( bytes ) );
		const rejected = await post( "invalid?" );
		expect( rejected.status ).toBe( 400 );
		await rejected.text();
		await expect( SubmitProjectProbeBake( "Content/hall.cselevelbin", metadata,
			{ ...assets, textures: [new Uint8Array( 17 )] }, undefined, url,
		) ).rejects.toThrow( "Probe bake could not be published (HTTP 400)" );
		expect( JSON.parse( await readFile( join( root, "Content/hall.cselight" ), "utf8" ) ) )
			.toEqual( manifest );

		const request = vi.spyOn( globalThis, "fetch" );
		try {
			const reason = new Error( "Bake cancelled before publication" );
			controller.abort( reason );
			await expect( SubmitProjectProbeBake( "Content/hall.cselevelbin", metadata, assets,
				controller.signal,
			) ).rejects.toBe( reason );
			expect( request ).not.toHaveBeenCalled();
		} finally {
			request.mockRestore();
		}
	} finally {
		await new Promise<void>( resolve => server.close( () => resolve() ) );
		await rm( root, { recursive: true, force: true } );
	}
} );
