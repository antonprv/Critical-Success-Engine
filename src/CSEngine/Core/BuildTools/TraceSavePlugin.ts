// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import type { Plugin } from "vite";

/**
 * Where the page posts a finished trace (the developer console's Trace.Stop).
 */
export const TraceSaveRoute = "/__cse/trace";

/** The project's folder for profiler files, as Unreal's Saved/Profiling. */
export function ProfilingDirectory( projectDirectory: string ): string {
	return join( projectDirectory, "Saved", "Profiling" );
}

/** A file name the page may ask for: no folders, the trace extension. */
export function TraceFileName( requested: string | null ): string {
	const name = basename( requested ?? "" ).replace( /[^\w.-]/gu, "_" );

	return `${ name === "" ? "Trace" : name.replace( /\.csetrace$/u, "" ) }.csetrace`;
}

/**
 * Saves a posted trace into the project's Saved/Profiling; answers with its
 * path.
 */
export async function SaveTrace(
	request: Pick<IncomingMessage, "url"> & AsyncIterable<Uint8Array>,
	response: Pick<ServerResponse, "statusCode" | "setHeader" | "end">,
	projectDirectory: string,
): Promise<void> {
	const url = new URL( request.url ?? "", "http://localhost" );
	const chunks: Uint8Array[] = [];

	for await ( const chunk of request ) {
		chunks.push( chunk );
	}
	const directory = ProfilingDirectory( projectDirectory );
	const path = join(
		directory,
		TraceFileName( url.searchParams.get( "name" ) ),
	);

	await mkdir( directory, { recursive: true } );
	await writeFile( path, Buffer.concat( chunks ) );
	response.statusCode = 200;
	response.setHeader( "Content-Type", "text/plain; charset=utf-8" );
	response.end( path );
}

/**
 * `vite dev` and `vite preview`: a trace the developer console stops goes into
 * the project's Saved/Profiling (a page can't write files itself).
 */
export function TraceSavePlugin( projectDirectory: string ): Plugin {
	const handle = (
		request: IncomingMessage,
		response: ServerResponse,
	): void => {
		if ( request.method !== "POST" ) {
			response.statusCode = 405;
			response.end();
			return;
		}
		SaveTrace( request, response, projectDirectory )
			.catch( ( error: Error ) => {
				response.statusCode = 500;
				response.end( error.message );
			} );
	};

	return {
		name: "cse-trace-save",

		configureServer( server ) {
			server.middlewares.use( TraceSaveRoute, handle );
		},

		configurePreviewServer( server ) {
			server.middlewares.use( TraceSaveRoute, handle );
		},
	};
}
