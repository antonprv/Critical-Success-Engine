// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { expect, it } from "vitest";
import { ProjectLogPlugin } from "../BuildTools/ProjectLogPlugin.ts";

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
		}
		finally {
			await server.close();
			rmSync( root, { recursive: true, force: true } );
		}
	},
);
