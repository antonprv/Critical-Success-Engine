// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
	writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer, type UserConfig } from "vite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import factory from "../vite.config";

let sandbox: string;

beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "cse-dev-cache-" ) );
} );

afterEach( () => {
	vi.unstubAllEnvs();
	rmSync( sandbox, { recursive: true, force: true } );
} );

function Project( folder: string, name = "Game" ): string {
	const file = join( sandbox, folder, name + ".cseproject" );
	mkdirSync( dirname( file ), { recursive: true } );
	writeFileSync( file, JSON.stringify( { Name: "SameGame" } ) );

	return file;
}

function Config( project: string, command: "serve" | "build" = "serve" ) {
	vi.stubEnv( "CSE_PROJECT", project );

	return ( factory as ( env: unknown ) => UserConfig )(
		{ mode: command === "serve" ? "development" : "production", command },
	);
}

it( "isolates optimizer caches of projects with identical names", () => {
	const a = Project( "A" );
	const b = Project( "B" );
	const first = Config( a ).cacheDir;
	const second = Config( b ).cacheDir;
	expect( first ).toBeDefined();
	expect( second ).toBeDefined();
	expect( first ).not.toBe( second );
	expect( relative( dirname( a ), first! ) )
		.toMatch( /^Saved[\\/]Cache[\\/]Vite[\\/]/ );
	expect( relative( dirname( b ), second! ) )
		.toMatch( /^Saved[\\/]Cache[\\/]Vite[\\/]/ );
} );

it( "reuses a descriptor cache and separates sibling descriptors", () => {
	const a = Project( "A" );
	const first = Config( a ).cacheDir;
	expect( first ).toBeDefined();
	expect( Config( dirname( a ) ).cacheDir ).toBe( first );
	expect( Config( a ).cacheDir ).toBe( first );
	const b = Project( "A", "Other" );
	expect( Config( b ).cacheDir ).not.toBe( first );
} );

it( "does not change the production build cache configuration", () => {
	expect( Config( Project( "A" ), "build" ).cacheDir ).toBeUndefined();
} );

it( "transforms decorators only in selected project JavaScript", async () => {
	const project = Project( "Game [one]" );
	const root = dirname( project );
	const source = `function Expose() {}
export class Probe { @Expose Value = 7; }
`;

	for ( const directory of ["Source", "SourceSibling"] ) {
		const folder = join( root, directory );
		mkdirSync( folder );
		writeFileSync( join( folder, "Probe.js" ), source );
	}
	const oxc = Config( project ).oxc;

	if ( oxc === undefined ) {
		throw new Error( "Project dev config must set oxc." );
	}
	const server = await createServer( {
		configFile: false, root, oxc,
		optimizeDeps: { noDiscovery: true, include: [] },
		server: { middlewareMode: true, hmr: false, watch: null },
	} );

	try {
		const own = await server.transformRequest( "/Source/Probe.js" );
		const sibling = await server.transformRequest(
			"/SourceSibling/Probe.js",
		);
		expect( own?.code ).not.toContain( "@Expose" );
		expect( own?.code ).toContain( "decorate" );
		expect( sibling?.code ).toContain( "@Expose" );
		const build = Config( project, "build" );
		expect( build.oxc ).toEqual( Config( project ).oxc );
	} finally {
		await server.close();
	}
} );

async function OptimizeProject( file: string, marker: string ) {
	const root = dirname( file );
	const dependency = join( root, "node_modules", "cache-fixture" );
	mkdirSync( dependency, { recursive: true } );
	writeFileSync( join( dependency, "package.json" ), JSON.stringify( {
		name: "cache-fixture", version: "1.0.0", type: "module",
		exports: "./index.js",
	} ) );
	writeFileSync(
		join( dependency, "index.js" ),
		`export const marker = ${ JSON.stringify( marker ) };`,
	);
	writeFileSync(
		join( root, "entry.ts" ),
		"import { marker } from \"cache-fixture\"; export { marker };",
	);
	const cacheDir = Config( file ).cacheDir!;
	const server = await createServer( {
		configFile: false, root, cacheDir, logLevel: "silent",
		optimizeDeps: { include: ["cache-fixture"], noDiscovery: true },
		server: { host: "127.0.0.1", port: 0, hmr: false },
	} );

	try {
		await server.listen( 0 );
		const address = server.httpServer!.address() as AddressInfo;
		const url = `http://127.0.0.1:${ address.port }`;
		await vi.waitFor( async () => {
			const entry = await fetch( url + "/entry.ts" );
			expect( entry.status ).toBe( 200 );
			const transformed = await entry.text();
			const importPath = /from\s+["']([^"']+)["']/.exec(
				transformed,
			)?.[1];
			expect( importPath ).toBeDefined();
			const response = await fetch( new URL( importPath!, url ) );
			expect( response.status ).toBe( 200 );
			expect( await response.text() ).toContain( marker );
			expect( existsSync( join( cacheDir, "deps", "_metadata.json" ) ) )
				.toBe( true );
		}, { timeout: 10000, interval: 100 } );
		return cacheDir;
	}
	finally {
		await server.close();
	}
}

it(
	"serves each project's real optimized dependency from its own cache",
	async () => {
		const first = await OptimizeProject( Project( "A" ), "CSE_CACHE_A" );
		const second = await OptimizeProject( Project( "B" ), "CSE_CACHE_B" );
		expect( first ).not.toBe( second );
		expect(
			readFileSync( join( first, "deps", "cache-fixture.js" ), "utf8" ),
		)
			.toContain( "CSE_CACHE_A" );
		expect(
			readFileSync( join( second, "deps", "cache-fixture.js" ), "utf8" ),
		)
			.toContain( "CSE_CACHE_B" );
	},
	30000,
);
