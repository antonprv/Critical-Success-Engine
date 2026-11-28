// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";

/** REA's command line (rea-agents, morluto/rea, MIT): the package's own script, run with this Node. */
export function ReaScript(): string {
	return createRequire( import.meta.url ).resolve( "rea-agents/scripts/rea.mjs" );
}

/** How a command is run (a test stands in for it): its arguments, where its stdout goes; resolves to its exit code. */
export type FReaRunCommand = ( args: string[], stdout: string ) => Promise<number>;

/** Runs REA in a Node of its own (a large analysis needs a large heap), its JSON result written to `stdout`. */
export const RunRea = ( args: string[], stdout: string, start: typeof spawn = spawn ): Promise<number> => new Promise( ( resolve, reject ) => {
	const out = createWriteStream( stdout );
	const child = start( process.execPath, ["--max-old-space-size=16384", ReaScript(), ...args], { stdio: ["ignore", "pipe", "ignore"] } );

	child.stdout.pipe( out );
	// (a file it can't write is a failure too)
	out.on( "error", reject );
	child.on( "error", ( error ) => {
		out.destroy();
		reject( error );
	} );
	child.on( "close", ( code ) => out.end( () => resolve( code ?? 1 ) ) );
} );

/** Runs a REA command for JSON; its parsed result (a failure says what it was). */
export async function Rea( args: string[], output: string, run: FReaRunCommand = RunRea ): Promise<unknown> {
	const code = await run( [...args, "--json"], output );
	const text = await readFile( output, "utf8" );

	if ( code !== 0 ) {
		throw new Error( `rea ${ args[0] } failed (${ code }): ${ text.slice( 0, 400 ) }` );
	}
	return JSON.parse( text ) as unknown;
}

/** @deprecated Use FReaRunCommand. */
export type { FReaRunCommand as RunCommand };
