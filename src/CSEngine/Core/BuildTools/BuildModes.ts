// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import type { Plugin } from "vite";

/**
 * The four ways the engine runs: `vite dev` and a Dev build as they always
 * were; a Test build is what players get (no source maps in it, its code
 * obfuscated, C# AOT-compiled with the IL stripped) but keeps the developer
 * console, the cheats and the profiler; a Prod build is a Test one without the
 * console and the cheats.
 */
export type FCoreBuildConfiguration = "Dev" | "Test" | "Prod";

/**
 * Vite's mode -> the configuration: development, test, anything else
 * (production).
 */
export function ConfigurationOf( mode: string ): FCoreBuildConfiguration {
	return mode === "development" ? "Dev" : mode === "test" ? "Test" : "Prod";
}

/**
 * What the code sees: `__DEV__` (a Dev build or the dev server),
 * `__CSE_CONSOLE__` (the console, cheats, profiler).
 */
export function BuildDefines( configuration: FCoreBuildConfiguration ): Record<
	string,
	string
> {
	return {
		__DEV__: JSON.stringify( configuration === "Dev" ),
		__CSE_CONSOLE__: JSON.stringify( configuration !== "Prod" ),
	};
}

/**
 * A Test or Prod build is hardened: obfuscated, its source maps kept beside it
 * rather than in it.
 */
export const IsHardened = (
	configuration: FCoreBuildConfiguration,
): boolean => (
	configuration !== "Dev"
);

/**
 * The obfuscator's settings: every name a chunk declares hidden; the code's
 * shape and its strings left alone - the string array put a decoder call on
 * every literal of the hot code (the perf stand: physics-2000 1842 -> 733 fps,
 * coin-hunt 5017 -> 3393; without it 1857 and 5648), control flow flattening
 * and dead code are slower still - and properties keep their names (the
 * workers' messages and the UI documents read them).
 */
export const ObfuscatorOptions = {
	compact: true,
	target: "browser",
	identifierNamesGenerator: "mangled-shuffled",
	// a chunk is an ES module: its top level is its own (exports keep their
	// names)
	renameGlobals: true,
	renameProperties: false,
	transformObjectKeys: false,
	stringArray: false,
	// (were the string array ever on: Vite fills these in after the chunks are
	// rendered - the hashed names of chunks, !~{00E}~, and its preload helpers;
	// hidden in the array they'd stay unfilled and every dynamic import fail)
	reservedStrings: ["!~\\{[0-9A-Za-z]+\\}~", "__VITE", "__vite"],
	splitStrings: false,
	controlFlowFlattening: false,
	deadCodeInjection: false,
	numbersToExpressions: false,
	selfDefending: false,
	debugProtection: false,
	disableConsoleOutput: false,
	unicodeEscapeSequence: false,
	simplify: true,
	sourceMap: true,
	sourceMapMode: "separate",
} as const;

/** What the plugin needs of javascript-obfuscator. */
export type FBuildObfuscate = (
	code: string,
	options: Record<string, unknown>,
) => {
	Code: string;
	Map: string;
};

/** javascript-obfuscator, loaded when a hardened build needs it. */
export async function LoadObfuscator(): Promise<FBuildObfuscate> {
	// Config runners can close before renderChunk. Resolve through Node.
	const obfuscator = createRequire( import.meta.url )(
		"javascript-obfuscator",
	) as typeof import( "javascript-obfuscator" );

	return ( code, options ) => {
		const result = obfuscator.obfuscate( code, options );

		return { Code: result.getObfuscatedCode(), Map: result.getSourceMap() };
	};
}

/**
 * Obfuscates every JavaScript chunk of a hardened build (the page's and the
 * workers'), its map chained to the bundle's.
 */
export function ObfuscatePlugin(
	configuration: FCoreBuildConfiguration,
	load: () => Promise<FBuildObfuscate> = LoadObfuscator,
): Plugin {
	let obfuscate: FBuildObfuscate | null = null;

	return {
		name: "cse-obfuscate",
		apply: "build",
		async renderChunk( code, chunk ) {
			if ( !IsHardened( configuration )
				|| !chunk.fileName.endsWith( ".js" ) ) {
				return null;
			}
			obfuscate ??= await load();
			const result = obfuscate(
				code,
				{ ...ObfuscatorOptions, inputFileName: chunk.fileName },
			);

			return {
				code: result.Code,
				map: JSON.parse( result.Map ) as never,
			};
		},
	};
}

/**
 * Where a hardened build's source maps go: beside the build, never in it (the
 * profiler reads them in dev).
 */
export const SymbolsDirectory = ( outDir: string ): string => (
	`${ outDir }.Symbols`
);

/** Every file under a folder, relative to it. */
async function Files( root: string, folder = root ): Promise<string[]> {
	const found: string[] = [];

	for ( const entry of await readdir( folder, { withFileTypes: true } ) ) {
		const path = join( folder, entry.name );

		found.push(
			...entry.isDirectory()
				? await Files( root, path )
				: [relative( root, path )],
		);
	}
	return found;
}

/**
 * Moves a build's .map files into its symbols folder (the bundles name none:
 * Vite's "hidden" maps).
 */
export async function MoveSymbols( outDir: string ): Promise<string[]> {
	const moved: string[] = [];

	for ( const file of ( await Files( outDir ) ).filter(
		( path ) => path.endsWith( ".map" ),
	) ) {
		const target = join( SymbolsDirectory( outDir ), file );

		await mkdir( dirname( target ), { recursive: true } );
		await rename( join( outDir, file ), target );
		moved.push( file );
	}
	return moved;
}

/**
 * A comment that names a source map (what a reverse engineering tool looks for
 * first).
 */
const MapComment = /^[ \t]*\/[/*][#@] ?sourceMappingURL=.*$/gmu;

/**
 * Takes every source map comment out of a build's scripts and styles (the .NET
 * runtime's copied ones too).
 */
export async function StripMapComments( outDir: string ): Promise<string[]> {
	const stripped: string[] = [];

	for ( const file of ( await Files( outDir ) ).filter(
		( path ) => /\.(?:m?js|css)$/u.test( path ),
	) ) {
		const path = join( outDir, file );
		const text = await readFile( path, "utf8" );
		const clean = text.replace( MapComment, "" );

		if ( clean !== text ) {
			await writeFile( path, clean );
			stripped.push( file );
		}
	}
	return stripped;
}

/**
 * A hardened build's file names: the hash alone (a name like
 * CsrWorkerScene-1a2b.js says what is inside).
 */
export function OutputNames( configuration: FCoreBuildConfiguration ): Record<
	string,
	string
> {
	return IsHardened( configuration )
		? {
			entryFileNames: "assets/[hash].js",
			chunkFileNames: "assets/[hash].js",
			assetFileNames: "assets/[hash][extname]",
		}
		: {};
}

/**
 * A hardened build: its maps "hidden" (no sourceMappingURL), then moved out of
 * the output.
 */
export function SymbolsPlugin( configuration: FCoreBuildConfiguration ): Plugin {
	let outDir = "";
	let written = false;

	return {
		name: "cse-symbols",
		apply: "build",
		configResolved( config ) {
			outDir = config.build.outDir;
		},
		writeBundle() {
			written = true;
		},
		async closeBundle() {
			if ( written && IsHardened( configuration ) ) {
				await MoveSymbols( outDir );
				await StripMapComments( outDir );
			}
		},
	};
}

/**
 * Vite's build.sourcemap: visible in Dev, hidden and moved out when hardened.
 */
export const SourceMapOf = (
	configuration: FCoreBuildConfiguration,
): boolean
	| "hidden" => ( IsHardened( configuration ) ? "hidden" : true );

/** @deprecated Use FCoreBuildConfiguration. */
export type { FCoreBuildConfiguration as BuildConfiguration };

/** @deprecated Use FBuildObfuscate. */
export type { FBuildObfuscate as Obfuscate };
