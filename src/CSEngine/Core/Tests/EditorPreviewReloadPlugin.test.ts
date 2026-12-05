// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { expect, it, vi } from "vitest";
import { EditorPreviewReloadPlugin } from "../BuildTools/EditorPreviewReloadPlugin";
import { EditorPlayPreviewEvent } from "../Source/Workers/Protocol/EditorPreviewProtocol";

it( "keeps the preview socket alive when Vite reloads the standalone game", async () => {
	const root = mkdtempSync( join( tmpdir(), "cse-preview-reload-" ) );
	const source = join( root, "Source" );
	const script = join( source, "Counter.ts" );
	mkdirSync( source );
	writeFileSync( script, "export const counter = 1;" );
	const server = await createServer( {
		configFile: false, root, logLevel: "silent",
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { host: "127.0.0.1", port: 0 },
		plugins: [EditorPreviewReloadPlugin( root )],
	} );
	const sockets: WebSocket[] = [];

	try {
		await server.listen( 0 );
		const origin = server.resolvedUrls!.local[0]!;
		const address = new URL( origin );
		address.protocol = "ws:";
		address.searchParams.set( "token", server.config.webSocketToken );
		const connect = async () => {
			const socket = new WebSocket( address, "vite-hmr" );
			const reloads: unknown[] = [];

			sockets.push( socket );
			socket.addEventListener( "message", event => {
				const message = JSON.parse( String( event.data ) );

				if ( message.type === "full-reload" ) {
					reloads.push( message );
				}
			} );
			await new Promise<void>( ( resolve, reject ) => {
				socket.addEventListener( "open", () => resolve(), { once: true } );
				socket.addEventListener( "error", reject, { once: true } );
			} );
			return { socket, reloads };
		};
		const preview = await connect();
		const standalone = await connect();
		const loaded = await fetch( new URL( "/Source/Counter.ts", origin ) );

		expect( await loaded.text() ).toContain( "counter = 1" );
		let registered = false;

		server.ws.on( EditorPlayPreviewEvent, () => {
			registered = true;
		} );
		preview.socket.send( JSON.stringify( {
			type: "custom", event: EditorPlayPreviewEvent, data: {},
		} ) );
		await vi.waitFor( () => expect( registered ).toBe( true ) );
		writeFileSync( script, "export const counter = 2;" );
		await vi.waitFor( () => expect( standalone.reloads ).toHaveLength( 1 ) );
		expect( preview.reloads ).toHaveLength( 0 );
		expect( await ( await fetch( new URL( "/Source/Counter.ts", origin ) ) ).text() )
			.toContain( "counter = 2" );
	} finally {
		for ( const socket of sockets ) {
			socket.close();
		}
		await server.close();
		rmSync( root, { recursive: true, force: true } );
	}
} );
