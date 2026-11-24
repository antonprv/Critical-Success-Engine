/** @vitest-environment node */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { once } from "node:events";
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
		const disallowed = await fetch( url );
		expect( disallowed.status ).toBe( 405 );
		expect( disallowed.headers.get( "allow" ) ).toBe( "POST" );
		await disallowed.text();
		const unsupported = await fetch( url, { method: "POST", body: "{}" } );
		expect( unsupported.status ).toBe( 415 );
		await unsupported.text();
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
		for ( const body of [
			null, { map: 123 }, { map: "Content/hall.cselevelbin", textures: null },
			{ map: "Content/hall.cselevelbin", textures: [] },
			{ map: "Content/hall.cselevelbin", textures: ["", "", ""] },
			{ map: "Content/hall.cselevelbin", textures: [""] },
			{ map: "Content/hall.cselevelbin", metadata, textures: [123] },
		] ) {
			const malformed = await fetch( url, {
				method: "POST", headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify( body ),
			} );
			expect( malformed.status ).toBe( 400 );
			expect( await malformed.json() ).toEqual( { Error: "Probe bake could not be published." } );
		}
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

it( "rejects an oversized stream and completes a disconnected request without publishing", async () => {
	const middleware = ProbeBakeMiddleware( tmpdir() );
	let handled: Promise<void> | undefined;
	const server = createServer( ( request, response ) => {
		const completion = middleware( request, response );
		if ( request.url === "/disconnect" ) handled = completion;
	} );
	try {
		server.listen( 0, "127.0.0.1" );
		await once( server, "listening" );
		const address = server.address();
		if ( !address || typeof address === "string" ) throw new Error( "Missing test server address" );
		const url = new URL( "http://127.0.0.1:" + address.port );
		const post = ( target: URL ) => httpRequest( target, {
			method: "POST", headers: { "content-type": "application/json" },
		} );
		const upload = post( url );
		const response = once( upload, "response" );
		const chunk = Buffer.alloc( 1024 * 1024 );
		for ( let index = 0; index < 91; index++ ) {
			if ( !upload.write( chunk ) ) await once( upload, "drain" );
		}
		upload.end();
		const [rejected] = await response;
		expect( rejected.statusCode ).toBe( 413 );
		rejected.resume();
		await once( rejected, "end" );

		const received = once( server, "request" );
		const disconnected = post( new URL( "/disconnect", url ) );
		disconnected.on( "error", () => {} );
		disconnected.write( "{" );
		await received;
		disconnected.destroy();
		if ( !handled ) throw new Error( "Middleware did not receive the request" );
		await handled;
	} finally {
		await new Promise<void>( resolve => server.close( () => resolve() ) );
	}
} );
