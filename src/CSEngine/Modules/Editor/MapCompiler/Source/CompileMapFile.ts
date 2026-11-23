import { mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { CompileMap } from "./CompileMap.ts";

/** Publishes a compiled file after all parsing and writing have succeeded. */
export async function CompileMapFile(
	source: string, output: string, signal?: AbortSignal,
): Promise<void> {
	if ( extname( source ).toLowerCase() !== ".csemap"
		|| extname( output ).toLowerCase() !== ".cselevelbin" ) {
		throw new Error( "Expected a .csemap input and a .cselevelbin output" );
	}
	const text = await readFile( source, { encoding: "utf8", signal } );
	const bytes = CompileMap( text, signal );
	const directory = await mkdtemp( join( dirname( output ), ".cse-map-" ) );
	const temporary = join( directory, "level.cselevelbin" );

	try {
		await writeFile( temporary, bytes, { flag: "wx", signal } );
		signal?.throwIfAborted();
		await rename( temporary, output );
	} finally {
		await rm( temporary, { force: true } );
		await rmdir( directory );
	}
}
