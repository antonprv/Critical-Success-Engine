// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
	ParsePlugin, type FCsePlugin,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";

/** An installed plugin: its folder and its descriptor. */
export interface FInstalledPlugin {
	Folder: string;
	Plugin: FCsePlugin;
}

/**
 * Every installed plugin in the folders (each subfolder with a .cseplugin), by
 * folder name.
 */
export function InstalledPluginsIn(
	directories: readonly string[],
): FInstalledPlugin[] {
	const found: FInstalledPlugin[] = [];

	for ( const directory of directories.filter( ( d ) => existsSync( d ) ) ) {
		for ( const folder of readdirSync( directory ).sort() ) {
			const path = join( directory, folder );
			const file = statSync( path ).isDirectory() ? readdirSync( path )
				.find( ( f ) => f.endsWith( ".cseplugin" ) ) : undefined;

			if ( file ) {
				found.push( {
					Folder: path,
					Plugin: ParsePlugin(
						readFileSync( join( path, file ), "utf8" ),
					),
				} );
			}
		}
	}
	return found;
}

/** @deprecated Use FInstalledPlugin. */
export type { FInstalledPlugin as InstalledPlugin };
