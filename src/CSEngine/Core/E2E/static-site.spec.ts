// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, test } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

// The built site as a plain static host serves it: the entry page, hashed
// assets, source maps, and the physics runtime copied from the .NET publish
// folder (here: the stand-in runtime from E2E/fixtures/mock-physics).

/** The built site's own folder: its maps are beside it, not served (Prod). */
const Symbols = join(
	import.meta.dirname,
	"..",
	".e2e",
	"mock",
	"dist.Symbols",
);

/** The entry script's path in the page (file names are only hashes). */
const EntryOf = ( html: string ): string => html.match(
	/<script type="module" crossorigin src="(\/assets\/[\w-]+\.js)">/,
)![1]!;

test.describe( "production build", () => {
	test(
		"index.html is the Vite entry: module script, stylesheet and the "
			+ "first-paint splash; the files are named by hash only",
		async ( { request } ) => {
			const html = await ( await request.get( "/" ) ).text();

			expect( html )
				.toMatch(
					// eslint-disable-next-line @cse/max-len
					/<script type="module" crossorigin src="\/assets\/[\w-]+\.js"><\/script>/,
				);
			expect( html )
				.toMatch(
					// eslint-disable-next-line @cse/max-len
					/<link rel="stylesheet" crossorigin href="\/assets\/[\w-]+\.css">/,
				);
			// no module names in the file names (index-..., Orchestrator-...):
			// each is an 8-character hash
			const names = [
				...html.matchAll( /\/assets\/([^"]+)\.(?:js|css)"/g ),
			]
				.map( ( match ) => match[1]! );

			expect( names.length ).toBeGreaterThan( 1 );
			for ( const name of names ) {
				expect( name ).toMatch( /^[\w-]{8}$/ );
			}
			expect( html ).toContain( "id=\"boot-splash\"" );
			expect( html ).not.toMatch( /js\/bundle|webpack/i );
		},
	);

	test(
		"the entry script is served, its source map is not (it is in the "
			+ "build's .Symbols)",
		async ( { request } ) => {
			const script = EntryOf( await ( await request.get( "/" ) ).text() );
			const js = await request.get( script );

			expect( js.status() ).toBe( 200 );
			expect( js.headers()["content-type"] ).toContain( "javascript" );
			const text = await js.text();

			// replaced at build time
			expect( text ).not.toContain( "__DEV__" );
			expect( text ).not.toContain( "sourceMappingURL" );
			const map = await request.get( `${ script }.map` );

			expect( map.headers()["content-type"] ?? "" )
				.not.toContain( "json" );
			expect( existsSync( join( Symbols, `${ script }.map` ) ) )
				.toBe( true );
		},
	);

	test( "the five workers are separate bundles", () => {
		// each worker's entry is the source of its own file's map
		const maps = readdirSync( join( Symbols, "assets" ) )
			.filter( ( file ) => file.endsWith( ".js.map" ) )
			.map( ( file ) => ( {
				file,
				sources: ( JSON.parse( readFileSync(
					join( Symbols, "assets", file ),
					"utf8",
				) ) as { sources: string[]; } ).sources,
			} ) );
		const files = [
			"RenderWorker",
			"PhysicsWorker",
			"GameLogicWorker",
			"AudioWorker",
			"UiWorker",
		].map( ( name ) => {
			const found = maps.filter( ( map ) => map.sources.some(
				( source ) => source.endsWith( `Workers/${ name }.ts` ),
			) );

			expect( found, name ).toHaveLength( 1 );
			return found[0]!.file;
		} );

		expect( new Set( files ).size ).toBe( 5 );
	} );

	test(
		"the physics runtime is served from /physics-wasm/_framework/",
		async ( { request } ) => {
			const dotnet = await request.get(
				"/physics-wasm/_framework/dotnet.js",
			);
			expect( dotnet.status() ).toBe( 200 );
			expect( dotnet.headers()["content-type"] )
				.toContain( "javascript" );

			// Static hosts differ: some (Vite's preview server) label a .gz
			// file `Content-Encoding: gzip`, so the client already gets the
			// decompressed bytes; others send the raw gzip. PhysicsWasmLoader
			// accepts both - so does this check.
			const wasm = await request.get(
				"/physics-wasm/_framework/dotnet.native.wasm.gz",
			);
			expect( wasm.status() ).toBe( 200 );
			let bytes = await wasm.body();

			if ( bytes[0] === 0x1f && bytes[1] === 0x8b ) {
				bytes = gunzipSync( bytes );
			}
			// "\0asm" - a real WebAssembly module
			expect( [...bytes.subarray( 0, 4 )] )
				.toEqual( [0x00, 0x61, 0x73, 0x6d] );
		},
	);

	test(
		"a missing physics file is not mistaken for the runtime",
		async ( { request } ) => {
			const response = await request.get(
				"/physics-wasm/_framework/does-not-exist.dll",
			);
			expect( response.headers()["content-type"] ?? "" ).not
				.toContain( "javascript" );
		},
	);
} );
