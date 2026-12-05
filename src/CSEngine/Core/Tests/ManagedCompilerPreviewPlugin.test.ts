// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer } from "vite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
	ManagedCompilerPreviewPlugin,
} from "../BuildTools/ManagedCompilerPreviewPlugin";
import { ProjectLogPlugin } from "../BuildTools/ProjectLogPlugin";
import { CSProjectLogSessions } from "../BuildTools/ProjectLogSessions";
import { ReloadPublishedManagedScripts } from "../BuildTools/ScriptsWasmPlugin";
import {
	EditorManagedCompilerReply, EditorManagedCompilerRequest,
} from "../Source/Workers/Protocol/EditorPreviewProtocol";

const Key = "1".repeat( 64 );
const Mvid = "661862c4-1aa0-4a54-a0d2-f974f37b0bf4";

it(
	"isolates managed compilers by Play ticket and closes them on stop, revoke "
		+ "and disconnect",
	async () => {
		const registry = new CSProjectLogSessions( Key );
		const root = mkdtempSync( join( tmpdir(), "cse-compiler-vite-" ) );
		const makeCompiler = () => ( {
			Ready: Promise.resolve(),
			Close: vi.fn( async () => {
			} ),
			Prepare: vi.fn(
				async () => ( { Status: "deferred" as const, Error: "test" } ),
			),
			Acknowledge: vi.fn( async () => {
			} ),
		} );
		const compilers: ReturnType<typeof makeCompiler>[] = [];
		const start = vi.fn( () => {
			const compiler = makeCompiler();

			compilers.push( compiler );
			return compiler;
		} );
		const preview = ManagedCompilerPreviewPlugin( registry, start );
		const server = await createServer( {
			configFile: false, root, logLevel: "silent",
			optimizeDeps: { noDiscovery: true, include: [] },
			server: { host: "127.0.0.1", port: 0 },
			plugins: [ProjectLogPlugin( "Game", undefined, registry ),
				preview],
		} );
		const sockets: WebSocket[] = [];

		try {
			await server.listen( 0 );
			const origin = server.resolvedUrls!.local[0]!;
			const address = new URL( origin );
			const ticketRoute = new URL( "/__cse/log-sessions", origin );
			const authorization = `Bearer ${ Key }`;
			const ticket = async ( play: boolean ) => {
				const response = await fetch( ticketRoute, { method: "POST",
					headers: {
						Authorization: authorization,
						"X-CSE-Play-Session": play ? "1" : "0",
					},
				} );

				expect( response.status ).toBe( 201 );
				return ( await response.json() as { token: string } ).token;
			};

			address.protocol = "ws:";
			address.searchParams.set( "token", server.config.webSocketToken );
			const connect = async () => {
				const socket = new WebSocket( address, "vite-hmr" );
				const replies = new Map<number, unknown>();
				const reloads: object[] = [];

				sockets.push( socket );
				socket.addEventListener( "message", event => {
					const message = JSON.parse( String( event.data ) );

					if ( message.event === EditorManagedCompilerReply ) {
						replies.set( message.data.requestId, message.data );
					}
					if ( message.type === "full-reload" ) {
						reloads.push( message );
					}
				} );
				await new Promise<void>( ( resolve, reject ) => {
					socket.addEventListener(
						"open",
						() => resolve(),
						{ once: true },
					);
					socket.addEventListener( "error", reject, { once: true } );
				} );
				return { socket, reloads, send( requestId: number, data: object ) {
					socket.send( JSON.stringify( {
						type: "custom", event: EditorManagedCompilerRequest,
						data: { requestId, ...data },
					} ) );
				}, replies };
			};
			const first = await connect();
			const second = await connect();
			const owner = await ticket( true );
			const external = await ticket( false );
			const other = await ticket( true );

			first.send( 1, { action: "start", token: owner, mvid: Mvid } );
			await vi.waitFor( () => expect( start ).toHaveBeenCalledOnce() );
			await vi.waitFor(
				() => expect( first.replies.get( 1 ) )
					.toMatchObject( { Status: "ready" } ),
			);
			ReloadPublishedManagedScripts( server.ws, preview.KeepsManagedPreview );
			await vi.waitFor( () => expect( second.reloads ).toHaveLength( 1 ) );
			expect( first.reloads ).toHaveLength( 0 );

			second.send( 2, { action: "start", token: owner, mvid: Mvid } );
			second.send( 3, { action: "start", token: external, mvid: Mvid } );
			second.send( 4, { action: "ack", id: 1, applied: true } );
			await vi.waitFor( () => expect( second.replies.size ).toBe( 3 ) );
			expect( [...second.replies.values()] ).toEqual(
				expect.arrayContaining(
					[2, 3, 4].map(
						requestId => expect.objectContaining(
							{ requestId, Status: "rejected" },
						),
					),
				),
			);
			expect( start ).toHaveBeenCalledOnce();
			expect( compilers[0]!.Acknowledge ).not.toHaveBeenCalled();

			second.send( 5, { action: "start", token: other, mvid: Mvid } );
			await vi.waitFor(
				() => expect( second.replies.get( 5 ) )
					.toMatchObject( { Status: "ready" } ),
			);
			first.send(
				6,
				{
					action: "prepare",
					source: "Source/Counter.cs",
					text: "return 3;",
				},
			);
			await vi.waitFor(
				() => expect( first.replies.get( 6 ) )
					.toMatchObject( { Status: "deferred" } ),
			);
			expect( compilers[0]!.Prepare ).toHaveBeenCalledOnce();
			expect( compilers[1]!.Prepare ).not.toHaveBeenCalled();
			first.send( 9, { action: "ack", id: 1, applied: true } );
			await vi.waitFor(
				() => expect( first.replies.get( 9 ) )
					.toMatchObject( { Status: "acknowledged" } ),
			);
			expect( compilers[0]!.Acknowledge ).toHaveBeenCalledWith( 1, true );

			let resolveLate!: (
				result: { Status: "deferred"; Error: string; },
			) => void;
			compilers[0]!.Prepare.mockReturnValueOnce(
				new Promise( resolve => {
					resolveLate = resolve;
				} ),
			);
			first.send(
				10,
				{
					action: "prepare",
					source: "Source/Counter.cs",
					text: "return 4;",
				},
			);
			await vi.waitFor(
				() => expect( compilers[0]!.Prepare )
					.toHaveBeenCalledTimes( 2 ),
			);
			first.send( 7, { action: "stop" } );
			await vi.waitFor(
				() => expect( first.replies.get( 7 ) )
					.toMatchObject( { Status: "stopped" } ),
			);
			expect( compilers[0]!.Close ).toHaveBeenCalledOnce();
			expect( compilers[1]!.Close ).not.toHaveBeenCalled();
			resolveLate( { Status: "deferred", Error: "late" } );

			await fetch( ticketRoute, { method: "DELETE", headers: {
				Authorization: authorization, "X-CSE-Log-Session": other,
			} } );
			await vi.waitFor(
				() => expect( compilers[1]!.Close ).toHaveBeenCalledOnce(),
			);
			first.send( 8, { action: "start", token: owner, mvid: Mvid } );
			await vi.waitFor(
				() => expect( first.replies.get( 8 ) )
					.toMatchObject( { Status: "ready" } ),
			);
			expect( first.replies.has( 10 ) ).toBe( false );
			first.socket.close();
			await vi.waitFor(
				() => expect( compilers[2]!.Close ).toHaveBeenCalledOnce(),
			);
		} finally {
			sockets.forEach( socket => socket.close() );
			await server.close();
			rmSync( root, { recursive: true, force: true } );
		}
	},
);
