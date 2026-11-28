// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// pnpm check <build folder>... [--readable]: runs REA (morluto/rea) over each build - its JavaScript analysis and its
// managed inspection of the C# - and fails when a hardened (Test, Prod) build gives anything back (Check.ts). With
// --readable it fails when a build gives nothing back: a Dev build checks that the check itself still sees.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Inspect, OwnNames, Problems, type FReverseCheckFindings } from "./Check.ts";

/** The engine's sources the check knows the names of. */
export function SourceRoots( engine: string ): string[] {
	return ["Core/Source", "Modules", "Programs"].map( ( folder ) => join( engine, folder ) );
}

/** One build's lines of the report, and whether it passed. */
export function Report( findings: FReverseCheckFindings, readable: boolean ): { Lines: string[]; Passed: boolean; } {
	const problems = Problems( findings );
	const lines = [
		`== ${ findings.Build }`,
		`   exports that keep the engine's names: ${ findings.Exported.length } (question 54)`,
		...findings.Assemblies.map( ( assembly ) => `   ${ assembly.Name }: ${ assembly.WithIl } of ${ assembly.Methods } methods with IL${
			assembly.Engine && assembly.WithIl > 0 ? " (the engine's, for the interpreter: question 55)" : "" }` ),
		...problems.map( ( problem ) => `   ! ${ problem }` ),
	];
	const passed = readable ? problems.length > 0 : problems.length === 0;

	lines.push( passed
		? `   ${ readable ? "readable, as a Dev build is" : "nothing to reverse engineer" }`
		: `   FAILED: ${ readable ? "the check sees nothing in a readable build" : "the build gives code back" }` );
	return { Lines: lines, Passed: passed };
}

export async function Main(
	args: readonly string[],
	log: ( line: string ) => void = console.log,
	inspect: typeof Inspect = Inspect,
	names: typeof OwnNames = OwnNames,
): Promise<number> {
	const readable = args.includes( "--readable" );
	const builds = args.filter( ( arg ) => !arg.startsWith( "--" ) ).map( ( build ) => resolve( build ) );

	if ( builds.length === 0 ) {
		log( "usage: pnpm check <build folder>... [--readable]" );
		return 2;
	}
	const own = await names( SourceRoots( join( dirname( fileURLToPath( import.meta.url ) ), "..", "..", ".." ) ) );
	let failed = 0;

	for ( const build of builds ) {
		const report = Report( await inspect( build, own ), readable );

		report.Lines.forEach( ( line ) => log( line ) );
		failed += report.Passed ? 0 : 1;
	}
	return failed === 0 ? 0 : 1;
}
