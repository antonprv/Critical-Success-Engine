// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Project-owned sources only; directory links cannot make the compiler read
 * outside UIComponents.
 */
export function ComponentFiles( project: string ): string[] {
	const root = join( project, "UIComponents" );
	const files: string[] = [];
	function Walk( folder: string ): void {
		for ( const entry of readdirSync( folder, { withFileTypes: true } )
			.sort( ( a, b ) => a.name.localeCompare( b.name ) ) ) {
			if ( entry.name.startsWith( "." )
				|| entry.name === "node_modules" ) {
				continue;
			}
			const path = join( folder, entry.name );

			if ( entry.isDirectory() ) {
				Walk( path );
			}
			else if ( entry.isFile() ) {
				files.push( path );
			}
		}
	}
	if ( existsSync( root ) ) {
		if ( lstatSync( root ).isSymbolicLink() || !lstatSync( root )
			.isDirectory() ) {
			throw new Error(
				"UIComponents must be a regular project directory",
			);
		}
		Walk( root );
	}
	return files;
}

export function UsesProjectQuasar( project: string ): boolean {
	return ComponentFiles( project )
		.filter( ( file ) => /\.(vue|ts|js)$/.test( file ) )
		.some(
			( file ) => /(?:from|import)\s*["']quasar["']/.test(
				readFileSync( file, "utf8" ),
			),
		);
}

/**
 * Production components are ordinary Vue imports, so the normal build can
 * tree-shake and harden their code.
 */
export function ProjectComponentImports( project: string ): string {
	const quasar = UsesProjectQuasar( project );

	return "{\n" + ComponentFiles( project )
		.filter( ( file ) => file.endsWith( ".vue" ) )
		.map(
			( file ) => (
				`${ JSON.stringify( relative( join( project, "UIComponents" ), file ).replaceAll( "\\", "/" ) ) }: async () => ({...await import(${ JSON.stringify( file.replaceAll( "\\", "/" ) ) }), Quasar: ${ quasar }})`
			),
		)
		.join( ",\n" ) + "\n}";
}
