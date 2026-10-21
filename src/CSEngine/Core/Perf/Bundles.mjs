// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The size of every game build: builds the Games Sample, each game template and the perf suite like `pnpm build`
// (with the real physics), then sums the files of each, raw and gzipped, by kind (JS, WASM, CSS...). Writes
// perf/bundles.json at the repository root and prints a Markdown table - what the modular build and CSRender are
// compared against (docs/perf/baseline.md).
//
//   pnpm perf:bundles

import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";
import { BundleSizes, Precompressed } from "./Metrics.mjs";

const Core = resolve( dirname( fileURLToPath( import.meta.url ) ), ".." );
const Repository = resolve( Core, "../../.." );
const Templates = join( Repository, "src", "Templates" );

/** The games: null is the Games Sample; then every template that isn't a program, then the perf suite. */
function Projects() {
	const templates = readdirSync( Templates )
		.map( ( name ) => join( Templates, name ) )
		.filter( ( folder ) => existsSync( join( folder, "Template.json" ) ) )
		.filter( ( folder ) => JSON.parse( readFileSync( join( folder, "Template.json" ), "utf8" ) ).Kind !== "Program" );
	return [null, ...templates, join( Repository, "src", "Perf", "PerfSuite" )];
}

function Files( folder ) {
	return readdirSync( folder, { recursive: true } )
		.map( ( name ) => join( folder, name ) )
		.filter( ( path ) => statSync( path ).isFile() )
		.map( ( path ) => {
			const bytes = readFileSync( path );
			// a precompressed file (.wasm.gz) is sent as it is
			const gzip = Precompressed( path ) ? bytes.length : gzipSync( bytes, { level: 9 } ).length;
			return { path: relative( folder, path ), bytes: bytes.length, gzip };
		} );
}

const results = {};
for ( const project of Projects() ) {
	const name = project ? basename( project ) : "GamesSample";
	const out = join( Core, ".perf", "bundles", name, "dist" );
	if ( project ) {
		process.env["CSE_PROJECT"] = project;
	}
	else {
		delete process.env["CSE_PROJECT"];
	}
	delete process.env["PHYSICS_WASM_DIR"];
	console.log( `[bundles] building ${ name }…` );
	await build( { root: Core, configFile: join( Core, "vite.config.ts" ), build: { outDir: out, emptyOutDir: true }, logLevel: "warn" } );
	const files = Files( out );
	const largest = files.filter( ( file ) => !file.path.endsWith( ".map" ) ).sort( ( a, b ) => b.bytes - a.bytes ).slice( 0, 5 )
		.map( ( file ) => ( { path: file.path.replaceAll( "\\", "/" ), kb: Number( ( file.bytes / 1024 ).toFixed( 1 ) ) } ) );
	results[name] = { ...BundleSizes( files ), largest };
}

mkdirSync( join( Repository, "perf" ), { recursive: true } );
writeFileSync( join( Repository, "perf", "bundles.json" ), `${ JSON.stringify( { date: new Date().toISOString(), projects: results }, null, "\t" ) }\n` );

const lines = [
	"| Project | files | total, KB | gzip, KB | JS, KB (gzip) | WASM, KB (sent) | CSS, KB | fonts, KB | other, KB | source maps, KB |",
	"|---|---|---|---|---|---|---|---|---|---|",
];
for ( const [name, size] of Object.entries( results ) ) {
	const { js, wasm, css, font, other, map } = size.kinds;
	lines.push( `| ${ name } | ${ size.files } | ${ size.kb } | ${ size.gzipKb } | ${ js.kb } (${ js.gzipKb }) | ${ wasm.kb } | ${ css.kb } | ${ font.kb } | ${ other.kb } | ${ map.kb } |` );
}
console.log( lines.join( "\n" ) );
