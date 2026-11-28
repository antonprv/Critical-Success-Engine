// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import type { FResolvedProject } from "./ProjectResolution.ts";
import { ReadResolvedProjectMaps } from "./ProjectMapAssets.ts";
import { ReadProjectMapModels } from "./ProjectMapModels.ts";

/**
 * Where a data asset sits next to the game (and where the dev server serves
 * it).
 */
export const DataUrl = ( id: string ): string => `data/${ id }.csedata`;

export function ProjectDataHooks(
	project: FResolvedProject,
): Pick<Plugin, "generateBundle" | "configureServer"> {
	return {
		// Data assets are copied next to the game as they are (not into the
		// code): editable without a rebuild.
		async generateBundle() {
			for ( const {
				Id, Path,
			} of project.Project.Data ) {
				const file = join( project.Directory, Path );
				const source = readFileSync( file, "utf8" );

				try {
					JSON.parse( source );
				} catch {
					throw new Error(
						`Data asset "${ Id }" (${ file }) is not JSON`,
					);
				}
				this.emitFile(
					{
						type: "asset", fileName: DataUrl( Id ), source,
					},
				);
			}
			const maps = ReadResolvedProjectMaps( project, true );

			for ( const [fileName, path] of ReadProjectMapModels( maps ) ) {
				this.emitFile(
					{ type: "asset", fileName, source: readFileSync( path ) },
				);
			}
			if ( maps.length ) {
				const { CompileMapDocument } = await import(
					"../Source/Engine/Scenes/CompiledMapDocument.ts",
				);

				for ( const { file, asset } of maps ) {
					this.emitFile( {
						type: "asset",
						fileName: asset.url,
						source: CompileMapDocument(
							readFileSync( file, "utf8" ),
						),
					} );
				}
			}
		},
		// In development, read from the project at every request: an edit shows
		// on reload.
		configureServer( server ) {
			server.middlewares.use( ( request, response, next ) => {
				const path = ( request.url ?? "" ).split( "?" )[0]!;

				if ( path.startsWith( "/Content/" ) ) {
					try {
						const model = ReadProjectMapModels(
							ReadResolvedProjectMaps( project, false ),
						)
							.get( decodeURIComponent( path.slice( 1 ) ) );

						if ( model ) {
							response.setHeader( "Content-Type", "application/octet-stream" );
							response.setHeader( "X-Content-Type-Options", "nosniff" );
							response.end( readFileSync( model ) );
							return;
						}
					} catch ( error ) {
						next( error );
						return;
					}
				}
				if ( path.startsWith( "/maps/" )
					&& path.endsWith( ".csemap" ) ) {
					try {
						const map = ReadResolvedProjectMaps( project, false )
							.find(
								( entry ) => path === `/${ entry.asset.url }`,
							);

						if ( map ) {
							response.setHeader(
								"Content-Type",
								"application/json",
							);
							response.end( readFileSync( map.file, "utf8" ) );
							return;
						}
					} catch ( error ) {
						next( error );
						return;
					}
				}
				const asset = project.Project.Data.find(
					( { Id } ) => path === `/${ DataUrl( Id ) }`,
				);

				if ( !asset ) {
					next();
					return;
				}
				response.setHeader( "Content-Type", "application/json" );
				response.end(
					readFileSync(
						join( project.Directory, asset.Path ),
						"utf8",
					),
				);
			} );
		},
	};
}
