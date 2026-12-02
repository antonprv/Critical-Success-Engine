// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ViteDevServer } from "vite";
import type {
	FScriptCatalogEntry,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";
import type { FScriptCatalogWatchScope } from "./ProjectScriptCatalog.ts";
import {
	CSProjectScriptCatalogRevision,
} from "./ProjectScriptCatalogRevision.ts";

export const ScriptCatalogEndpoint = "/__cse/script-catalog";

export function ConfigureScriptCatalogDev(
	server: ViteDevServer, scope: FScriptCatalogWatchScope,
	build: ( signal: AbortSignal ) => Promise<readonly FScriptCatalogEntry[]>,
	virtualId: string,
): CSProjectScriptCatalogRevision {
	const invalidate = (): void => {
		for ( const environment of Object.values( server.environments ) ) {
			const graph = environment.moduleGraph;
			const module = graph.getModuleById( virtualId );

			if ( module ) {
				graph.invalidateModule( module );
			}
		}
	};
	const catalog = new CSProjectScriptCatalogRevision(
		build, invalidate,
		detail => server.config.logger.error(
			"[cse-script-catalog] " + detail,
		),
	);
	const changed = ( event: string, file: string ): void => {
		if ( ( event === "change" || event === "add" || event === "unlink" )
			&& scope.Contains( file ) ) {
			catalog.Changed();
		}
	};
	server.watcher.add( [...scope.Roots] );
	server.httpServer!.once( "listening", () => {
		server.watcher.on( "all", changed );
		catalog.Start();
	} );
	server.httpServer!.once( "close", () => {
		server.watcher.off( "all", changed );
		catalog.Close();
	} );
	server.middlewares.use( ( request, response, next ) => {
		if ( request.url?.split( "?" )[0] !== ScriptCatalogEndpoint ) {
			next();
			return;
		}
		response.setHeader( "Cache-Control", "no-store" );
		if ( request.method !== "GET" ) {
			response.setHeader( "Allow", "GET" );
			response.statusCode = 405;
			response.end();
			return;
		}
		response.setHeader( "Content-Type", "application/json" );
		response.statusCode = 200;
		response.end( JSON.stringify( catalog.Snapshot ) );
	} );
	return catalog;
}
