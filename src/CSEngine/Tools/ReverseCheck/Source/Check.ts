// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { ReadJsEvidence, ReadManagedEvidence } from "./Evidence.ts";
import { Rea, RunRea, type FReaRunCommand } from "./Rea.ts";
import { WebcilToPe } from "./Webcil.ts";

/** Every file under a folder (relative, with forward slashes), skipping what `skip` names. */
export async function Files( root: string, skip: ( name: string ) => boolean = () => false, folder = root ): Promise<string[]> {
	const found: string[] = [];

	for ( const entry of await readdir( folder, { withFileTypes: true } ) ) {
		if ( skip( entry.name ) ) {
			continue;
		}
		const path = join( folder, entry.name );

		found.push( ...entry.isDirectory() ? await Files( root, skip, path ) : [relative( root, path ).replace( /\\/gu, "/" )] );
	}
	return found;
}

/**
 * The names the engine's own code declares (classes, functions, enums, interfaces of its .ts and .vue sources), six
 * letters or more: what a reverse engineer would most want back, and what a hardened build must not give.
 */
export async function OwnNames( roots: readonly string[] ): Promise<Set<string>> {
	const names = new Set<string>();
	const declaration = /\b(?:class|function|enum|interface)\s+([A-Z][A-Za-z0-9]{5,})/gu;

	for ( const root of roots ) {
		const skip = ( name: string ) => name === "node_modules" || name === "Vendor" || name === "coverage" || name === "Tests" || name.startsWith( "." );

		for ( const file of ( await Files( root, skip ) ).filter( ( path ) => /\.(?:ts|vue)$/u.test( path ) && !path.endsWith( ".d.ts" ) ) ) {
			for ( const match of ( await readFile( join( root, file ), "utf8" ) ).matchAll( declaration ) ) {
				names.add( match[1]! );
			}
		}
	}
	return names;
}

/** What a reverse engineering pass got out of one build. */
export interface FReverseCheckFindings {
	Build: string;
	/** Source maps in the build itself. */
	MapFiles: string[];
	/** Scripts and styles that name a source map. */
	MapComments: string[];
	/** Scripts REA found a source map for. */
	ScriptsWithMaps: string[];
	/** Files whose name says which of the engine's modules is inside (CsrWorkerScene-1a2b.js). */
	NamedFiles: string[];
	/** The engine's own names REA read off declarations. */
	Declared: string[];
	/** The engine's own names left as export names (exports keep theirs: question 54). */
	Exported: string[];
	/**
	 * The engine's and the game's assemblies: their methods, and how many still have IL to decompile (the engine's
	 * keep what Mono's interpreter runs: question 55; the game's must have none).
	 */
	Assemblies: { Name: string; Methods: number; WithIl: number; Engine: boolean; }[];
}

/** An assembly of the engine or the game (not the .NET runtime's). */
export const IsOwnAssembly = ( file: string ): boolean => /_framework\/[^/]+\.wasm(?:\.gz)?$/u.test( file )
	&& !/\/(?:System\.|Microsoft\.|mscorlib|netstandard|dotnet\.|aot-instances)/u.test( file );

/** An assembly of the engine (its scripting runtime, the physics) rather than the game's own C#. */
export const IsEngineAssembly = ( file: string ): boolean => /\/(?:CSEngine\.|CSPhysics|Physics|FastMath)[^/]*$/u.test( file );

/** Runs the pass on a build folder: its files, REA's JavaScript analysis, REA's managed inspection of each assembly. */
export async function Inspect( build: string, own: ReadonlySet<string>, run: FReaRunCommand = RunRea ): Promise<FReverseCheckFindings> {
	const work = await mkdtemp( join( tmpdir(), "cse-reverse-" ) );

	try {
		const files = await Files( build );
		const scripts = files.filter( ( path ) => /\.(?:m?js|css)$/u.test( path ) );
		const comments: string[] = [];

		for ( const file of scripts ) {
			if ( /[#@] ?sourceMappingURL=/u.test( await readFile( join( build, file ), "utf8" ) ) ) {
				comments.push( file );
			}
		}
		const js = ReadJsEvidence( await Rea( ["analyze-javascript-application", build, "--integrity-policy", "record-and-continue"], join( work, "js.json" ), run ) );
		const assemblies: FReverseCheckFindings["Assemblies"] = [];

		for ( const file of files.filter( IsOwnAssembly ) ) {
			const dll = join( work, basename( file ).replace( /\.wasm(?:\.gz)?$/u, ".dll" ) );

			await writeFile( dll, WebcilToPe( await readFile( join( build, file ) ) ) );
			const methods = ReadManagedEvidence( await Rea( ["inspect-managed-members", dll], `${ dll }.json`, run ) );

			assemblies.push( {
				Name: file, Methods: methods.length, WithIl: methods.filter( ( method ) => method.IlBytes > 0 ).length, Engine: IsEngineAssembly( file ),
			} );
		}
		const stems = files.map( ( path ) => basename( path ).replace( /-[\w-]{6,}(?=\.)/u, "" ).replace( /\..*$/u, "" ) );

		return {
			Build: build,
			MapFiles: files.filter( ( path ) => path.endsWith( ".map" ) ),
			MapComments: comments,
			ScriptsWithMaps: js.SourceMaps,
			// (code only: a game's data files are named by the game)
			NamedFiles: files.filter( ( path, i ) => /\.(?:m?js|css|wasm)$/u.test( path ) && own.has( stems[i]! ) ),
			Declared: [...js.Declared].filter( ( name ) => own.has( name ) ).sort(),
			Exported: [...js.Exports].filter( ( name ) => own.has( name ) ).sort(),
			Assemblies: assemblies,
		};
	}
	finally {
		await rm( work, { recursive: true, force: true } );
	}
}

/** What keeps a hardened (Test, Prod) build from passing; nothing for one that resists. */
export function Problems( findings: FReverseCheckFindings ): string[] {
	const problems: string[] = [];
	const list = ( what: string, items: readonly string[] ) => {
		if ( items.length > 0 ) {
			problems.push( `${ what } (${ items.length }): ${ items.slice( 0, 12 ).join( ", " ) }${ items.length > 12 ? ", ..." : "" }` );
		}
	};

	list( "source maps in the build", findings.MapFiles );
	list( "files that name a source map", findings.MapComments );
	list( "scripts REA found a source map for", findings.ScriptsWithMaps );
	list( "files named after the engine's modules", findings.NamedFiles );
	list( "the engine's names REA read off declarations", findings.Declared );
	list( "the game's assemblies with IL to decompile", findings.Assemblies.filter( ( assembly ) => !assembly.Engine && assembly.WithIl > 0 ).map( ( assembly ) => `${ assembly.Name } (${ assembly.WithIl }/${ assembly.Methods } methods)` ) );
	return problems;
}

/** @deprecated Use FReverseCheckFindings. */
export type { FReverseCheckFindings as Findings };
