import {
	mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResolvedConfig } from "vite";
import { expect, it } from "vitest";
import {
	EngineIconFiles, EngineIconsPlugin, EngineWindowIcon,
} from "../BuildTools/EngineIcons";

it( "copies platform icons into relative and absolute build outputs", () => {
	expect( EngineWindowIcon( "win32" ) ).toBe( "EngineIcon.ico" );
	expect( EngineWindowIcon( "linux" ) ).toBe( "EngineIcon.png" );
	const root = mkdtempSync( join( tmpdir(), "cse-icons-" ) );

	try {
		const source = join( root, "source" );
		mkdirSync( source );
		for ( const file of EngineIconFiles ) {
			writeFileSync( join( source, file ), file );
		}
		for ( const outDir of ["dist", join( root, "absolute" )] ) {
			const plugin = EngineIconsPlugin( source );
			( plugin.configResolved as ( c: ResolvedConfig ) => void )( {
				root, build: { outDir },
			} as ResolvedConfig );
			( plugin.writeBundle as () => void )();
			const output = outDir === "dist" ? join( root, outDir ) : outDir;

			for ( const file of EngineIconFiles ) {
				expect( readFileSync( join( output, "assets", file ), "utf8" ) )
					.toBe( file );
			}
		}
	} finally {
		rmSync( root, { recursive: true, force: true } );
	}
} );
