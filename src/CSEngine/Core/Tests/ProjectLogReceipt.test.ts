// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { expect, it, vi } from "vitest";
import { CSLogger } from "../Source/Logging/Logger";
import { ELogType } from "../Source/Logging/LogType";
import { ProjectLogPlugin } from "../BuildTools/ProjectLogPlugin.ts";
import {
	ReadProjectLogs,
} from "../../Programs/Desktop/Source/Main/ProjectLogStatus";

it(
	"acknowledges a replay only once after a committed response is lost",
	async () => {
		const root = mkdtempSync( join( tmpdir(), "cse-log-receipt-" ) );
		const key = "a".repeat( 64 );
		let lose = false;
		const server = await createServer( {
			root, configFile: false, logLevel: "silent",
			server: { host: "127.0.0.1", port: 0, ws: false },
			plugins: [{
				name: "lose-one-ack",
				configureServer( instance ) {
					instance.middlewares.use( ( req, res, next ) => {
						if ( lose
						&& req.method === "POST"
						&& req.url === "/__cse/logs" ) {
							lose = false;
							const end = res.end.bind( res );

							res.end = ( ( ...args: unknown[] ) => {
								if ( res.statusCode === 204 ) {
									res.destroy();
									return res;
								}
								return Reflect.apply( end, res, args );
							} ) as typeof res.end;
						}
						next();
					} );
				},
			}, ProjectLogPlugin( join( root, "Game.cseproject" ), root, key )],
		} );

		try {
			await server.listen();
			const address = server.httpServer?.address();

			if ( !address || typeof address === "string" ) {
				throw new Error( "Missing listener" );
			}
			const base = "http://127.0.0.1:" + address.port;
			const issue = async () => {
				const response = await fetch( base + "/__cse/log-sessions", {
					method: "POST", headers: { Authorization: "Bearer " + key },
				} );

				expect( response.status ).toBe( 201 );
				return await response.json() as { id: string; token: string; };
			};
			const first = await issue();
			const second = await issue();
			const producer = "11111111-1111-4111-8111-111111111111";
			const body = JSON.stringify( { records: [{
				Time: "2026-12-06", Severity: "Warning",
				Category: "Physics", Message: "identical message",
			}] } );
			const post = ( token: string, batch?: string, payload = body ) => (
				fetch(
					base + "/__cse/logs", {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							"X-CSE-Log-Session": token,
							...( batch === undefined
								? {}
								: { "X-CSE-Log-Batch": batch } ),
						},
						body: payload,
					},
				)
			);
			const path = join( root, "Saved", "Logs", "Game.log" );

			lose = true;
			await expect( post( first.token, producer + ":1" ) ).rejects
				.toThrow();
			const persisted = readFileSync( path, "utf8" );

			expect( ( await post( first.token, producer + ":1" ) ).status )
				.toBe( 204 );
			expect( readFileSync( path, "utf8" ) ).toBe( persisted );
			expect(
				( await post(
					first.token,
					producer + ":1",
					body.replace( "identical", "different" ),
				) ).status,
			).toBe( 409 );
			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 409 );
			expect( ( await post( first.token, producer + ":2" ) ).status )
				.toBe( 204 );
			expect( ( await post( first.token, producer + ":1" ) ).status )
				.toBe( 409 );
			expect( ( await post( second.token, producer + ":1" ) ).status )
				.toBe( 204 );
			expect( ( await post( first.token, "invalid" ) ).status )
				.toBe( 400 );
			expect( ( await post( first.token ) ).status ).toBe( 204 );
			const feed = await ( await fetch(
				base + "/__cse/logs?after=1",
			) ).json();

			expect(
				feed.records.map( ( r: { Session: string; } ) => r.Session ),
			)
				.toEqual( [first.id, first.id, second.id, first.id] );

			// A refused write must not create a receipt.
			rmSync( path );
			mkdirSync( path );
			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 500 );
			rmSync( path, { recursive: true } );
			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 204 );
			const restored = readFileSync( path, "utf8" );

			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 204 );
			expect( readFileSync( path, "utf8" ) ).toBe( restored );
			// The receipt budget is independent of the bounded log feed.
			for ( let index = 1; index < 64; index++ ) {
				const other = index.toString( 16 ).padStart( 8, "0" )
				+ "-1111-4111-8111-111111111111";

				expect( ( await post( first.token, other + ":1" ) ).status )
					.toBe( 204 );
			}
			expect(
				( await post(
					first.token,
					"ffffffff-1111-4111-8111-111111111111:1",
				) ).status,
			).toBe( 429 );
			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 204 );
			expect( ( await post( first.token, producer + ":4" ) ).status )
				.toBe( 204 );
			expect( ( await post( second.token, producer + ":2" ) ).status )
				.toBe( 204 );
			const revoked = await fetch( base + "/__cse/log-sessions", {
				method: "DELETE", headers: {
					Authorization: "Bearer " + key,
					"X-CSE-Log-Session": first.token,
				},
			} );

			expect( revoked.status ).toBe( 204 );
			expect( ( await post( first.token, producer + ":3" ) ).status )
				.toBe( 403 );

			// Exercise the actual runtime sender and real HTTP receiver
			// together.
			const client = await issue();
			const actualFetch = globalThis.fetch;
			const calls: { Header: string | null; Body: string; }[] = [];
			const warn = vi.spyOn( console, "warn" )
				.mockImplementation( () => {
				} );
			const log = vi.spyOn( console, "log" )
				.mockImplementation( () => {
				} );
			const originalHost = self.location.hostname;
			self.location.hostname = "localhost";
			try {
				CSLogger.InitializeProjectLogSession(
					`#cse-log-session=${ client.token }`,
				);
				vi.stubGlobal(
					"fetch",
					( input: string, init: RequestInit ) => {
						calls.push( {
							Header: new Headers( init.headers ).get(
								"X-CSE-Log-Batch",
							),
							Body: String( init.body ),
						} );
						return actualFetch( base + input, init );
					},
				);
				lose = true;
				CSLogger.LogInfo( "CLIENT_ACK_LOST_FIRST", "Gameplay" );
				CSLogger.FlushToDisk();
				await vi.waitFor( () => expect( warn ).toHaveBeenCalled() );
				expect(
					readFileSync( path, "utf8" )
						.match( /CLIENT_ACK_LOST_FIRST/gu ),
				).toHaveLength( 1 );
				CSLogger.LogInfo( "CLIENT_ACK_LOST_SECOND", "Gameplay" );
				expect( await CSLogger.DrainProjectLog() ).toBe( true );
				expect( calls ).toHaveLength( 3 );
				expect( calls[0]?.Header ).toMatch( /^[a-f0-9-]{36}:1$/u );
				expect( calls[1] ).toEqual( calls[0] );
				expect( calls[2]?.Header )
					.toBe( calls[0]?.Header?.replace( /:1$/u, ":2" ) );
				const disk = readFileSync( path, "utf8" );
				expect( disk.match( /CLIENT_ACK_LOST_FIRST/gu ) )
					.toHaveLength( 1 );
				expect( disk.match( /CLIENT_ACK_LOST_SECOND/gu ) )
					.toHaveLength( 1 );
				const result = await ( await actualFetch(
					base + "/__cse/logs?after=1",
				) ).json() as {
					records: {
						Session: string;
						Message: string;
						Category: string;
					}[];
				};
				const clientRows = result.records.filter(
					r => r.Session === client.id,
				);
				expect( clientRows.map( r => r.Category ) )
					.toEqual( ["Gameplay", "Gameplay"] );
				for ( const row of clientRows ) {
					expect( row ).toMatchObject( {
						SourceFile: expect.stringMatching(
							/ProjectLogReceipt\.test\.ts$/u,
						),
						SourceLine: expect.any( Number ),
					} );
				}
				const diskRows = disk.trim().split( "\n" )
					.map(
						line => JSON.parse( line ) as {
							Session: string;
							Category: string;
						},
					);
				expect(
					diskRows.filter( r => r.Session === client.id )
						.map( r => r.Category ),
				).toEqual( ["Gameplay", "Gameplay"] );
				expect(
					result.records.filter( r => r.Session === client.id )
						.map( r => r.Message.split( " " ).at( -1 ) ),
				).toEqual( [
					"CLIENT_ACK_LOST_FIRST", "CLIENT_ACK_LOST_SECOND",
				] );
			}
			finally {
				CSLogger.InitializeProjectLogSession( "" );
				self.location.hostname = originalHost;
				vi.unstubAllGlobals();
				warn.mockRestore();
				log.mockRestore();
			}
		}
		finally {
			await server.close();
			rmSync( root, { recursive: true, force: true } );
		}
	},
);

it(
	"preserves structured caller and stack from the actual sender through "
		+ "disk, feed and Desktop reader",
	async () => {
		const root = mkdtempSync( join( tmpdir(), "cse-log-metadata-" ) );
		const server = await createServer( {
			root, configFile: false, logLevel: "silent",
			server: { host: "127.0.0.1", port: 0, ws: false },
			plugins: [
				ProjectLogPlugin( join( root, "Game.cseproject" ), root ),
			],
		} );
		const actualFetch = globalThis.fetch;
		const originalHost = self.location.hostname;
		const log = vi.spyOn( console, "error" ).mockImplementation( () => {
		} );

		try {
			await server.listen();
			const address = server.httpServer?.address();

			if ( !address
			|| typeof address === "string" ) {
				throw new Error( "Missing listener" );
			}
			const base = "http://127.0.0.1:" + address.port;
			self.location.hostname = "localhost";
			CSLogger.InitializeProjectLogSession( "" );
			vi.stubGlobal(
				"fetch",
				( input: string, init: RequestInit ) => actualFetch(
					base + input,
					init,
				),
			);
			const error = new Error( "structured fault" );
			error.stack =
				"Error: structured fault\n    at Update "
				+ "(C:/Games/Moon/Source/Player.ts:14:2)";
			CSLogger.LogException( error, "running", "Gameplay" );
			CSLogger.LogManaged(
				ELogType.Warning,
				"[C#] Player.cs(14): managed",
				{
					SourceFile: "Player.cs",
					SourceLine: 14,
					Category: "Gameplay",
				},
			);
			CSLogger.LogManaged( ELogType.Error, "[C#] legacy text" );
			CSLogger.LogManaged(
				ELogType.Error,
				"[C#] managed fault",
				{ Stack: "at Faulty.Update()" },
			);
			expect( await CSLogger.DrainProjectLog() ).toBe( true );
			const path = join( root, "Saved", "Logs", "Game.log" );
			const rows = readFileSync( path, "utf8" ).trim()
				.split( "\n" )
				.map( line => JSON.parse( line ) as Record<string, unknown> );
			const disk = rows[0];
			expect( disk ).toMatchObject( {
				Category: "Gameplay", Severity: "Error",
				SourceFile: expect.stringMatching(
					/ProjectLogReceipt\.test\.ts$/u,
				),
				SourceLine: expect.any( Number ), Stack: error.stack,
				Message: expect.stringContaining( "structured fault" ),
			} );
			const payload = await ( await actualFetch(
				base + "/__cse/logs?after=1",
			) ).json();
			expect( rows ).toHaveLength( 4 );
			expect( rows[1] )
				.toMatchObject(
					{
						Origin: "CSharp",
						Category: "Gameplay",
						SourceFile: "Player.cs",
						SourceLine: 14,
						Severity: "Warning",
					},
				);
			expect( rows[2] )
				.toMatchObject( { Origin: "CSharp", Severity: "Error" } );
			expect( rows[2] ).not.toHaveProperty( "SourceFile" );
			expect( rows[3] )
				.toMatchObject(
					{ Origin: "CSharp", Stack: "at Faulty.Update()" },
				);
			expect( rows[3] ).not.toHaveProperty( "SourceLine" );
			expect( payload.records ).toEqual( rows );
			vi.unstubAllGlobals();
			expect( ( await ReadProjectLogs( base, 1 ) ).records )
				.toEqual( rows );
		} finally {
			CSLogger.InitializeProjectLogSession( "" );
			self.location.hostname = originalHost;
			vi.unstubAllGlobals();
			log.mockRestore();
			await server.close();
			rmSync( root, {recursive: true, force: true} );
		}
	},
);
