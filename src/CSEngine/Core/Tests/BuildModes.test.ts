// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	BuildDefines, ConfigurationOf, IsHardened, LoadObfuscator, MoveSymbols,
	ObfuscatePlugin, ObfuscatorOptions, OutputNames, SourceMapOf,
	StripMapComments, SymbolsDirectory, SymbolsPlugin,
} from "../BuildTools/BuildModes";

type Hook = ( ...args: unknown[] ) => unknown;

describe( "the four build modes", () => {
	it( "maps Vite's modes and gives each its switches", () => {
		expect(
			["development", "test", "production", "staging"].map(
				ConfigurationOf,
			),
		).toEqual( ["Dev", "Test", "Prod", "Prod"] );
		expect( BuildDefines( "Dev" ) )
			.toEqual( { __DEV__: "true", __CSE_CONSOLE__: "true" } );
		expect( BuildDefines( "Test" ) )
			.toEqual( { __DEV__: "false", __CSE_CONSOLE__: "true" } );
		expect( BuildDefines( "Prod" ) )
			.toEqual( { __DEV__: "false", __CSE_CONSOLE__: "false" } );
		expect(
			[IsHardened( "Dev" ), IsHardened( "Test" ), IsHardened( "Prod" )],
		).toEqual( [false, true, true] );
		expect(
			[
				SourceMapOf( "Dev" ),
				SourceMapOf( "Test" ),
				SourceMapOf( "Prod" ),
			],
		).toEqual( [true, "hidden", "hidden"] );
		expect( OutputNames( "Dev" ) ).toEqual( {} );
		expect( OutputNames( "Prod" ) )
			.toEqual(
				{
					entryFileNames: "assets/[hash].js",
					chunkFileNames: "assets/[hash].js",
					assetFileNames: "assets/[hash][extname]",
				},
			);
		// the code's shape stays: hot code would be several times slower
		expect( ObfuscatorOptions )
			.toMatchObject(
				{
					controlFlowFlattening: false,
					deadCodeInjection: false,
					renameProperties: false,
					stringArray: false,
				},
			);
	} );

	it(
		"obfuscates a hardened build's JavaScript chunks, its map chained",
		async () => {
			const obfuscate = vi.fn(
				() => ( {
					Code: "var a;",
					Map: "{\"version\":3,\"mappings\":\"\"}",
				} ),
			);
			const load = vi.fn( async () => obfuscate );
			const hook = ObfuscatePlugin( "Test", load ).renderChunk as Hook;

			expect(
				await hook( "let secret;", { fileName: "assets/index.js" } ),
			)
				.toEqual(
					{ code: "var a;", map: { version: 3, mappings: "" } },
				);
			expect( obfuscate )
				.toHaveBeenCalledWith(
					"let secret;",
					expect.objectContaining(
						{
							inputFileName: "assets/index.js",
							renameGlobals: true,
						},
					),
				);
			expect( await hook( "x", { fileName: "assets/style.css" } ) )
				.toBeNull();
			await hook( "y", { fileName: "b.js" } );
			expect( load ).toHaveBeenCalledTimes( 1 );
			expect(
				await ( ObfuscatePlugin( "Dev", load ).renderChunk as Hook )(
					"x",
					{ fileName: "a.js" },
				),
			).toBeNull();
		},
	);

	it(
		"uses javascript-obfuscator: names and strings gone, the code still "
			+ "runs",
		async () => {
			const obfuscate = await LoadObfuscator();
			const result = obfuscate(
				"function SecretPlan(amount) { const message = 'launch the "
				+ "rockets'; return message + amount; } globalThis.result = "
				+ "SecretPlan(3);",
				{ ...ObfuscatorOptions, inputFileName: "a.js" },
			);

			expect( result.Code ).not.toContain( "SecretPlan" );
			// (its strings stay: a decoder call on each would slow the hot
			// code)
			expect( result.Code ).toContain( "launch" );
			new Function( result.Code )();
			expect( ( globalThis as { result?: string; } ).result )
				.toBe( "launch the rockets3" );
			expect( JSON.parse( result.Map ).version ).toBe( 3 );
			// Vite's placeholders of chunk names stay as they are: it fills
			// them in after the obfuscation
			const chunk = obfuscate(
				"export const load = () => import('./!~{00E}~.js'); const deps "
					+ "= "
				+ "'__VITE_PRELOAD__';",
				{ ...ObfuscatorOptions, inputFileName: "b.js" },
			);

			expect( chunk.Code ).toContain( "!~{00E}~" );
			expect( chunk.Code ).toContain( "__VITE_PRELOAD__" );
		},
	);

	it( "moves a hardened build's maps beside it, never in it", async () => {
		const out = mkdtempSync( join( tmpdir(), "cse-build-" ) );

		try {
			mkdirSync( join( out, "assets", "deep" ), { recursive: true } );
			writeFileSync( join( out, "index.html" ), "" );
			writeFileSync( join( out, "assets", "index.js" ), "" );
			writeFileSync( join( out, "assets", "index.js.map" ), "{}" );
			writeFileSync( join( out, "assets", "deep", "w.js.map" ), "{}" );
			// the .NET runtime's own comment (its map isn't shipped)
			const comment = "source" + "MappingURL";
			writeFileSync(
				join( out, "assets", "runtime.js" ),
				"run();\n//# " + comment + "=dotnet.runtime.js.map\n",
			);
			writeFileSync(
				join( out, "assets", "a.css" ),
				"a{}\n/*# " + comment + "=a.css.map */",
			);
			const plugin = SymbolsPlugin( "Prod" );

			( plugin.configResolved as Hook )( { build: { outDir: out } } );
			// A failed build preserves its previous output and original error.
			await ( plugin.closeBundle as Hook )();
			expect( existsSync( join( out, "assets", "index.js.map" ) ) )
				.toBe( true );
			( plugin.writeBundle as Hook )();
			await ( plugin.closeBundle as Hook )();
			expect( existsSync( join( out, "assets", "index.js.map" ) ) )
				.toBe( false );
			expect(
				readFileSync(
					join( SymbolsDirectory( out ), "assets", "index.js.map" ),
					"utf8",
				),
			).toBe( "{}" );
			expect(
				existsSync(
					join(
						SymbolsDirectory( out ),
						"assets",
						"deep",
						"w.js.map",
					),
				),
			).toBe( true );
			expect( existsSync( join( out, "assets", "index.js" ) ) )
				.toBe( true );
			expect(
				readFileSync( join( out, "assets", "runtime.js" ), "utf8" ),
			).toBe( "run();\n\n" );
			expect( readFileSync( join( out, "assets", "a.css" ), "utf8" ) )
				.toBe( "a{}\n" );
			expect( await StripMapComments( out ) ).toEqual( [] );
			// a Dev build keeps what it has (none)
			writeFileSync( join( out, "x.map" ), "" );
			const dev = SymbolsPlugin( "Dev" );

			( dev.configResolved as Hook )( { build: { outDir: out } } );
			( dev.writeBundle as Hook )();
			await ( dev.closeBundle as Hook )();
			expect( existsSync( join( out, "x.map" ) ) ).toBe( true );
			expect( await MoveSymbols( out ) ).toEqual( ["x.map"] );
		}
		finally {
			rmSync( out, { recursive: true, force: true } );
			rmSync( SymbolsDirectory( out ), { recursive: true, force: true } );
		}
	} );
} );
