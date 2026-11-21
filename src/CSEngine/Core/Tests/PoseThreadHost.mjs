// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Loads the pose-thread entry through Vite on this worker thread. The parent
// transforms modules; this thread evaluates them and runs GameLogicRuntime.

import { parentPort, workerData } from "node:worker_threads";
import {
	ESModulesEvaluator,
	ModuleRunner,
	createNodeImportMeta,
} from "vite/module-runner";

if ( !parentPort ) {
	throw new Error( "Pose thread host needs a parent port." );
}

const port = parentPort;
const pending = new Map();

port.on( "message", ( message ) => {
	if ( !message || message.kind !== "vite-result" ) {
		return;
	}
	const waiter = pending.get( message.id );

	if ( !waiter ) {
		return;
	}
	pending.delete( message.id );
	waiter( message );
} );

let nextId = 0;

function invoke( payload ) {
	const id = ++nextId;

	return new Promise( ( resolve ) => {
		const timer = setTimeout( () => {
			pending.delete( id );
			resolve( { error: { message: "vite invoke timed out" } } );
		}, 60_000 );

		pending.set( id, ( message ) => {
			clearTimeout( timer );
			resolve( message.error
				? { error: message.error }
				: { result: message.result } );
		} );
		port.postMessage( { kind: "vite", id, payload } );
	} );
}

const runner = new ModuleRunner( {
	transport: { invoke },
	hmr: false,
	sourcemapInterceptor: false,
	createImportMeta: createNodeImportMeta,
}, new ESModulesEvaluator() );

globalThis.self = { location: { hostname: "test.invalid" } };
globalThis.__DEV__ = true;
globalThis.__CSE_CONSOLE__ = true;

try {
	const loaded = await runner.import( workerData.entry );

	if ( typeof loaded.start !== "function" ) {
		throw new Error( "Pose thread entry has no start." );
	}
	await loaded.start( port );
} catch ( error ) {
	port.postMessage( {
		kind: "failed",
		message: error instanceof Error
			? error.stack ?? error.message
			: String( error ),
	} );
}
