import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { preProcessFile } from "typescript";
import { expect, it } from "vitest";

const OptionalPackage = /^(?:@cse\/(?:world-[^/]+|level-transitions|compiled-maps|map-physics|navigation|nav-[^/]+|ai-[^/]+|htn-[^/]+))(?:\/|$)/;
const OptionalSource = /\/Modules\/Engine\/(?:World[^/]+|LevelTransitions|CompiledMaps|MapPhysics|Navigation|Nav[^/]+|AI[^/]+|HTN[^/]+)(?:\/|$)/;

it( "keeps optional world, navigation and AI packages outside Core source dependencies", () => {
	const core = resolve( import.meta.dirname, "../Source" );
	const violations: string[] = [];

	for ( const entry of readdirSync( core, { recursive: true, withFileTypes: true } ) ) {
		if ( !entry.isFile() || !/\.[cm]?[jt]sx?$/.test( entry.name ) ) {
			continue;
		}
		const file = join( entry.parentPath, entry.name );
		const { importedFiles } = preProcessFile( readFileSync( file, "utf8" ), true, true );

		for ( const { fileName } of importedFiles ) {
			const absolute = resolve( entry.parentPath, fileName ).replaceAll( "\\", "/" );

			if ( OptionalPackage.test( fileName ) || OptionalSource.test( absolute ) ) {
				violations.push( `${ file }: ${ fileName }` );
			}
		}
	}
	expect( violations ).toEqual( [] );
} );
