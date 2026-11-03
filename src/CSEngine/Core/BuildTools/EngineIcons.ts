import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

/** Shared vector, desktop raster and Windows resource icons. */
export const EngineIconFiles = [
	"EngineIcon.svg", "EngineIcon.png", "EngineIcon.ico",
] as const;

/** Electron uses ICO on Windows and PNG on Linux. */
export const EngineWindowIcon = ( platform: NodeJS.Platform ): string => (
	platform === "win32" ? "EngineIcon.ico" : "EngineIcon.png"
);

/** Keep platform icons at stable paths beside Vite's hashed assets. */
export function CopyEngineIcons( source: string, output: string ): void {
	const assets = join( output, "assets" );
	mkdirSync( assets, { recursive: true } );
	for ( const file of EngineIconFiles ) {
		copyFileSync( join( source, file ), join( assets, file ) );
	}
}

/** Include native icons in every build, independent of the HTML favicon. */
export function EngineIconsPlugin( source: string ): Plugin {
	let output = "";

	return {
		name: "cse-engine-icons",
		apply: "build",
		configResolved( config ) {
			output = resolve( config.root, config.build.outDir );
		},
		writeBundle() {
			CopyEngineIcons( source, output );
		},
	};
}
