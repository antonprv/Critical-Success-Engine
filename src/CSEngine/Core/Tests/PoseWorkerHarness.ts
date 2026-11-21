// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { createServer, type DevEnvironment, type ViteDevServer } from "vite";

const Here = fileURLToPath( new URL( ".", import.meta.url ) );

export async function openPoseServer(): Promise<ViteDevServer> {
	return createServer( {
		configFile: resolve( Here, "../vitest.config.ts" ),
		logLevel: "error",
		server: {
			middlewareMode: true,
			hmr: false,
			watch: null,
		},
	} );
}

export function openPoseWorker(
	server: ViteDevServer,
	entry: string,
): Worker {
	const worker = new Worker(
		new URL( "./PoseThreadHost.mjs", import.meta.url ),
		{
			execArgv: [],
			workerData: {
				entry: fileURLToPath( new URL( entry, import.meta.url ) ),
			},
		},
	);

	worker.on( "message", ( message: unknown ) => {
		if ( !isRecord( message ) || message["kind"] !== "vite" ) {
			return;
		}
		void answer( server, worker, message );
	} );
	return worker;
}

export function waitKind(
	worker: Worker,
	kind: string,
	timeoutMs: number,
): Promise<Record<string, unknown>> {
	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			reject( new Error( `pose thread missed ${ kind }` ) );
		}, timeoutMs );
		let settled = false;
		const finish = ( run: () => void ): void => {
			if ( settled ) {
				return;
			}
			settled = true;
			clearTimeout( timer );
			run();
		};

		worker.on( "error", ( error ) => {
			finish( () => reject( error ) );
		} );
		worker.on( "exit", ( code ) => {
			if ( code !== 0 ) {
				finish( () => reject(
					new Error( `pose thread exited ${ code }` ),
				) );
			}
		} );
		worker.on( "message", ( message: unknown ) => {
			if ( !isRecord( message ) ) {
				return;
			}
			if ( message["kind"] === kind ) {
				finish( () => resolve( message ) );
			}
			if ( message["kind"] === "failed" ) {
				const text = message["message"];

				finish( () => reject( new Error(
					typeof text === "string" ? text : "pose thread failed",
				) ) );
			}
		} );
	} );
}

async function answer(
	server: ViteDevServer,
	worker: Worker,
	message: Record<string, unknown>,
): Promise<void> {
	const id = message["id"];

	try {
		const result = await fetchOnServer( server, message["payload"] );

		worker.postMessage( { kind: "vite-result", id, result } );
	} catch ( error ) {
		worker.postMessage( {
			kind: "vite-result",
			id,
			error: {
				message: error instanceof Error
					? error.message
					: String( error ),
				stack: error instanceof Error ? error.stack : undefined,
			},
		} );
	}
}

async function fetchOnServer(
	server: ViteDevServer,
	payload: unknown,
): Promise<unknown> {
	const body = isRecord( payload ) ? payload["data"] : null;
	const env = server.environments.ssr as DevEnvironment | undefined;

	if ( !env ) {
		throw new Error( "The SSR environment is not available." );
	}
	if ( !isRecord( body ) || typeof body["name"] !== "string"
		|| !Array.isArray( body["data"] ) ) {
		throw new Error( "Vite invoke payload is not a call." );
	}
	const name = body["name"];
	const data = body["data"] as unknown[];

	if ( name === "fetchModule" ) {
		const [id, importer, options] = data;

		if ( typeof id !== "string" ) {
			throw new Error( "fetchModule id is not a string." );
		}
		return env.fetchModule(
			id,
			typeof importer === "string" ? importer : undefined,
			options as Parameters<DevEnvironment["fetchModule"]>[2],
		);
	}
	if ( name === "getBuiltins" ) {
		return ( env.config.resolve.builtins ?? [] ).map( ( builtin ) => (
			typeof builtin === "string"
				? { type: "string", value: builtin }
				: {
					type: "RegExp",
					source: builtin.source,
					flags: builtin.flags,
				}
		) );
	}
	throw new Error( `Unknown vite invoke ${ name }.` );
}

function isRecord( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object";
}
