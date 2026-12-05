// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Plugin, WebSocketClient } from "vite";
import { EditorPlayPreviewEvent } from "../Source/Workers/Protocol/EditorPreviewProtocol.ts";

/** Project script saves refresh standalone tabs. Embedded Play uses the method bridge. */
export function EditorPreviewReloadPlugin( projectDirectory: string ): Plugin {
	const root = resolve( projectDirectory, "Source" );
	const previews = new WeakSet<WebSocketClient>();

	return {
		name: "cse-editor-preview-reload",
		apply: "serve",
		configureServer( server ) {
			server.ws.on( EditorPlayPreviewEvent, ( _payload, client ) => {
				previews.add( client );
			} );
		},
		hotUpdate: {
			order: "post",
			handler( { file, modules, server } ) {
				const sourcePath = relative( root, file );

				if ( this.environment.name !== "client" || !modules.length
					|| isAbsolute( sourcePath ) || sourcePath === ".."
					|| sourcePath.startsWith( `..${ sep }` )
					|| !/\.[cm]?[jt]sx?$/i.test( sourcePath ) ) {
					return;
				}
				const clients = [...server.ws.clients];

				if ( !clients.some( client => previews.has( client ) ) ) {
					return;
				}
				for ( const client of clients ) {
					if ( !previews.has( client ) ) {
						client.send( { type: "full-reload", path: "*", triggeredBy: file } );
					}
				}

				// Vite already invalidated the changed file in the module graph.
				return [];
			},
		},
	};
}
