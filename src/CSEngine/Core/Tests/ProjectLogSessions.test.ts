// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { expect, it } from "vitest";
import { ProjectLogPlugin } from "../BuildTools/ProjectLogPlugin.ts";
import { CSProjectLogSessions } from "../BuildTools/ProjectLogSessions.ts";

it(
	"owns Play sessions and notifies only active revocation listeners",
	async () => {
		const key = "a".repeat( 64 );
		expect( () => new CSProjectLogSessions( "invalid" ) )
			.toThrow( "Invalid Desktop log session key" );
		const sessions = new CSProjectLogSessions( key );
		const server = await createServer( {
			configFile: false, logLevel: "silent",
			server: { host: "127.0.0.1", port: 0, ws: false },
			plugins: [
				ProjectLogPlugin( "Game.cseproject", undefined, sessions ),
			],
		} );

		try {
			await server.listen();
			const address = server.httpServer?.address();

			if ( !address
			|| typeof address === "string" ) {
				throw new Error(
					"Missing listener",
				);
			}
			const url = `http://127.0.0.1:${ address.port }/__cse/log-sessions`;
			const headers = { Authorization: `Bearer ${ key }` };
			expect( ( await fetch( url, { method: "POST" } ) ).status )
				.toBe( 403 );
			expect(
				( await fetch(
					url,
					{
						method: "POST",
						headers: { ...headers, Origin: "http://localhost" },
					},
				) ).status,
			).toBe( 403 );
			const unsupported = await fetch( url, { headers } );
			expect( unsupported.status ).toBe( 405 );
			expect( unsupported.headers.get( "Allow" ) ).toBe( "POST, DELETE" );
			const host = await ( await fetch(
				url,
				{ method: "POST", headers },
			) ).json() as { token: string; };
			const play = await ( await fetch(
				url,
				{
					method: "POST",
					headers: { ...headers, "X-CSE-Play-Session": "1" },
				},
			) ).json() as { token: string; id: string; };
			expect( sessions.OwnsPlay( host.token ) ).toBe( false );
			expect( sessions.OwnsPlay( play.token ) ).toBe( true );
			expect( sessions.Session( play.token ) ).toBe( play.id );
			const revoked: string[] = [];
			const detached: string[] = [];
			const remove = sessions.OnRevoke( token => revoked.push( token ) );
			sessions.OnRevoke( token => detached.push( token ) )();
			const receipt = "11111111-1111-4111-8111-111111111111:1";
			expect( sessions.PrepareBatch( undefined, receipt, "{}" ) )
				.toEqual( { Status: 403 } );
			expect( sessions.PrepareBatch( "unknown", receipt, "{}" ) )
				.toEqual( { Status: 403 } );
			expect( sessions.PrepareBatch( play.token, [receipt], "{}" ) )
				.toEqual( { Status: 400 } );
			expect(
				sessions.PrepareBatch(
					play.token,
					receipt.replace( /:1$/u, ":9007199254740993" ),
					"{}",
				),
			).toEqual( { Status: 400 } );
			const revoke = ( token?: string ) => fetch(
				url,
				{
					method: "DELETE",
					headers: {
						...headers,
						...( token ? { "X-CSE-Log-Session": token } : {} ),
					},
				},
			);
			expect( ( await revoke() ).status ).toBe( 204 );
			expect( ( await revoke( "unknown" ) ).status ).toBe( 204 );
			expect( ( await revoke( play.token ) ).status ).toBe( 204 );
			expect( ( await revoke( play.token ) ).status ).toBe( 204 );
			expect( revoked ).toEqual( [play.token] );
			expect( detached ).toEqual( [] );
			expect( sessions.OwnsPlay( play.token ) ).toBe( false );
			expect( sessions.Session( play.token ) ).toBeNull();
			remove();
			expect( ( await revoke( host.token ) ).status ).toBe( 204 );
			expect( revoked ).toEqual( [play.token] );
		}
		finally {
			await server.close();
		}
	},
);

it( "binds accepted runtime logs to revocable project sessions", async () => {
	const serverList: ViteDevServer[] = [];
	const root = mkdtempSync( join( tmpdir(), "cse-log-sessions-" ) );
	const open = async ( name: string, key: string ) => {
		const directory = join( root, name );
		const project = join( directory, `${ name }.cseproject` );
		const server = await createServer( {
			root, configFile: false, logLevel: "silent",
			server: { host: "127.0.0.1", port: 0, ws: false },
			plugins: [ProjectLogPlugin( project, directory, key )],
		} );
		serverList.push( server );
		await server.listen();
		const address = server.httpServer?.address();

		if ( !address || typeof address === "string" ) {
			throw new Error( "Vite did not bind its loopback listener" );
		}
		const base = `http://127.0.0.1:${ address.port }`;

		return { directory, project, base, key, http: server.httpServer! };
	};
	const control = (
		server: { base: string; key: string; },
		token?: string,
	) => (
		fetch( `${ server.base }/__cse/log-sessions`, {
			method: token ? "DELETE" : "POST",
			headers: {
				Authorization: `Bearer ${ server.key }`,
				...( token ? { "X-CSE-Log-Session": token } : {} ),
			},
		} )
	);
	const batch = JSON.stringify( { records: [{
		Time: "2026-12-05T00:00:00Z", Severity: "Info",
		Category: "Runtime", Message: "test session",
	}] } );
	const post = ( base: string, token?: string, receipt?: string ) => fetch(
		`${ base }/__cse/logs`,
		{
			method: "POST",
			headers: {
				Origin: base, "Content-Type": "application/json",
				...( token ? { "X-CSE-Log-Session": token } : {} ),
				...( receipt ? { "X-CSE-Log-Batch": receipt } : {} ),
			},
			body: batch,
		},
	);

	try {
		const a = await open( "Moon", "a".repeat( 64 ) );
		const b = await open( "Sun", "b".repeat( 64 ) );

		expect( ( await post( a.base ) ).status ).toBe( 403 );
		expect( ( await control( { ...a, key: b.key } ) ).status ).toBe( 403 );
		const opened = await control( a );

		expect( opened.status ).toBe( 201 );
		const first = await opened.json() as { id: string; token: string; };

		const receipt = "11111111-1111-4111-8111-111111111111:1";
		const other = await ( await control( b ) ).json() as {
			id: string; token: string;
		};

		expect( ( await post( b.base, first.token, receipt ) ).status )
			.toBe( 403 );
		expect( ( await post( a.base, first.token, receipt ) ).status )
			.toBe( 204 );
		expect( ( await post( b.base, other.token, receipt ) ).status )
			.toBe( 204 );
		const otherPath = join( b.directory, "Saved/Logs/Game.log" );
		const otherLog = readFileSync( otherPath, "utf8" );

		expect( ( await post( b.base, other.token, receipt ) ).status )
			.toBe( 204 );
		expect( ( await post( a.base, other.token, receipt ) ).status )
			.toBe( 403 );
		expect( ( await post( a.base, first.token, receipt ) ).status )
			.toBe( 204 );
		expect( readFileSync( otherPath, "utf8" ) ).toBe( otherLog );
		const arriving = new Promise<void>( resolve => {
			a.http.prependOnceListener( "request", () => resolve() );
		} );
		const partial = request( `${ a.base }/__cse/logs`, {
			method: "POST",
			headers: { "X-CSE-Log-Session": first.token, Origin: a.base },
		} );
		const response = new Promise<number | undefined>(
			( resolve, reject ) => {
				partial.once( "response", result => {
					result.resume();
					resolve( result.statusCode );
				} );
				partial.once( "error", reject );
			},
		);

		try {
			partial.write( batch.slice( 0, 1 ) );
			await arriving;
			expect( ( await control( a, first.token ) ).status ).toBe( 204 );
			partial.end( batch.slice( 1 ) );
			expect( await response ).toBe( 403 );
		}
		finally {
			partial.destroy();
			await response.catch( () => undefined );
		}
		expect( ( await post( a.base, first.token, receipt ) ).status )
			.toBe( 403 );
		expect( ( await post( b.base, other.token, receipt ) ).status )
			.toBe( 204 );
		const second = await ( await control( a ) ).json() as {
			token: string;
		};

		expect( ( await post( a.base, second.token ) ).status ).toBe( 204 );
		const gameLog = readFileSync(
			join( a.directory, "Saved/Logs/Game.log" ),
			"utf8",
		);
		const feed = await ( await fetch(
			`${ a.base }/__cse/logs?after=1`,
		) ).json();

		expect( feed.records ).toHaveLength( 2 );
		expect( feed.records[0] )
			.toMatchObject( { Project: a.project, Session: first.id } );
		expect( gameLog ).toContain( first.id );
		expect( gameLog ).not.toContain( first.token );
		expect( gameLog ).not.toContain( other.id );
		const otherFeed = await ( await fetch(
			`${ b.base }/__cse/logs?after=1`,
		) ).json();

		expect( otherFeed.records ).toHaveLength( 1 );
		expect( otherFeed.records[0] )
			.toMatchObject( { Project: b.project, Session: other.id } );
		expect( readFileSync( otherPath, "utf8" ) ).toBe( otherLog );
		expect( otherLog ).not.toContain( first.id );
		for ( let index = 1; index < 32; index++ ) {
			const next = await control( a );

			expect( next.status ).toBe( 201 );
			await next.text();
		}
		expect( ( await control( a ) ).status ).toBe( 429 );
	}
	finally {
		await Promise.all( serverList.map( server => server.close() ) );
		rmSync( root, { recursive: true, force: true } );
	}
} );
