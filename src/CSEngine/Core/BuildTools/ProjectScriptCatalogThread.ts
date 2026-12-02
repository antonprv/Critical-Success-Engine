// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Worker, type WorkerOptions } from "node:worker_threads";
import type {
	FScriptCatalogEntry,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";
import type { FResolvedProject } from "./ProjectResolution.ts";
import type { FInstalledPlugin } from "./InstalledPlugins.ts";
import type { FBuildProjectRules } from "./ProjectModuleRules.ts";

interface FProjectScriptCatalogWorkerResponse {
	ok: boolean;
	entries?: FScriptCatalogEntry[];
	error?: { message?: string; stack?: string; };
}

/** Run synchronous TypeScript analysis away from Vite's HTTP event loop. */
export function BuildProjectScriptCatalogInWorker(
	project: FResolvedProject,
	installed: readonly FInstalledPlugin[],
	rules: FBuildProjectRules,
	signal: AbortSignal,
	createWorker: ( url: URL, options: WorkerOptions ) => Worker
		= ( url, options ) => new Worker( url, options ),
): Promise<readonly FScriptCatalogEntry[]> {
	if ( signal.aborted ) {
		return Promise.reject( new Error( "Script catalog build aborted" ) );
	}

	return new Promise( ( resolve, reject ) => {
		const worker = createWorker(
			new URL( "./ProjectScriptCatalogWorker.cjs", import.meta.url ),
			{
				name: "CSE Script Catalog",
				execArgv: [
					"--experimental-transform-types",
					"--disable-warning=ExperimentalWarning",
				],
				workerData: { project, installed, rules },
			},
		);
		let settled = false;
		const finish = ( complete: () => void ): void => {
			if ( settled ) {
				return;
			}
			settled = true;
			signal.removeEventListener( "abort", abort );
			void worker.terminate().catch( () => undefined );
			complete();
		};
		const abort = (): void => finish(
			() => reject( new Error( "Script catalog build aborted" ) ),
		);

		worker.once(
			"message",
			( result: FProjectScriptCatalogWorkerResponse ) => {
				if ( !result.ok ) {
					const error = new Error(
						result.error?.message
						?? "The script catalog worker failed.",
					);

					if ( result.error?.stack ) {
						error.stack = result.error.stack;
					}
					finish( () => reject( error ) );
					return;
				}
				finish( () => resolve( result.entries ?? [] ) );
			},
		);
		worker.once( "messageerror", error => finish( () => reject( error ) ) );
		worker.once( "error", error => finish( () => reject( error ) ) );
		worker.once( "exit", code => {
			if ( !settled ) {
				finish( () => reject(
					new Error(
						"The script catalog worker exited with code " + code,
					),
				) );
			}
		} );

		signal.addEventListener( "abort", abort, { once: true } );
		if ( signal.aborted ) {
			abort();
		}
	} );
}
