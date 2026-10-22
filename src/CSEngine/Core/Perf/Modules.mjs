// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The engine cut into modules, checked (ModuleRules.ts): a project is built with the core
// alone, with each optional module, and with all of them ("Engine"); a build must have none of the files and none of
// the code of a module it hasn't, and each marker must be found where its module is (so the markers stay true). Then
// what each module weighs: its build against the core's. Writes perf/modules.json at the repository root, prints a
// table, exits with 1 if a check failed.
//
//   pnpm check:modules

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";
import { BundleSizes, Precompressed } from "./Metrics.mjs";

const Core = resolve( dirname( fileURLToPath( import.meta.url ) ), ".." );
const Repository = resolve( Core, "../../.." );
const Work = join( Core, ".perf", "modules" );

/**
 * What gives each optional module away in a build: its files (by their path in the build) and names in its code that
 * minifying keeps (methods, uniforms, messages).
 */
const Markers = {
	Physics: { Files: [ /^physics-wasm\//, /PhysicsWorker-[^/]*\.js$/ ], Text: [ "SweepProjectile", "RegisterCharacter" ] },
	Sdf: { Files: [ /SdfWorker-[^/]*\.js$/, /MeshWorker-[^/]*\.js$/ ], Text: [ "FindStandingPlace", "cseSdfWorld" ] },
	// (its WASM is the project's C# scripts': a project without a .csproj has none either way)
	CSharpScripting: { Files: [], Text: [ "This C# runtime can't take calls" ] },
	Audio: { Files: [ /AudioWorker-[^/]*\.js$/ ], Text: [ "createBufferSource" ] },
	// (in every build: what every game draws with)
	CSRender: { Files: [], Text: [ "WebGPU is not available, running under WebGL2 backend" ] },
};

/** The builds: what the project's module depends on, and the engine modules that brings. */
const Cases = [
	{ Name: "Core", Needs: [], Has: [ "CSRender" ] },
	{ Name: "Physics", Needs: [ "Physics" ], Has: [ "Physics", "CSRender" ] },
	{ Name: "Sdf", Needs: [ "Sdf" ], Has: [ "Physics", "Sdf", "CSRender" ] },
	{ Name: "CSharpScripting", Needs: [ "CSharpScripting" ], Has: [ "CSharpScripting", "CSRender" ] },
	{ Name: "Audio", Needs: [ "Audio" ], Has: [ "Audio", "CSRender" ] },
	{ Name: "Engine", Needs: [ "Engine" ], Has: Object.keys( Markers ) },
];

/** A project of one empty game module whose rules file needs `needs`. */
function MakeProject( folder, name, needs ) {
	rmSync( folder, { recursive: true, force: true } );
	mkdirSync( join( folder, "Source" ), { recursive: true } );
	const module = `${ name }Game`;
	writeFileSync( join( folder, `${ name }.cseproject` ), JSON.stringify( {
		FileVersion: 1, Name: name, Modules: [ { Name: module, Primary: true, Entry: `Source/${ module }Module.ts` } ],
	}, null, 2 ) );
	writeFileSync(
		join( folder, "Source", `${ module }Module.ts` ),
		"import { GameModule } from \"@cse/core/modules\";\n\nexport default class Game extends GameModule {}\n",
	);
	writeFileSync(
		join( folder, "Source", `${ module }.Build.ts` ),
		`export default { PublicDependencies: ${ JSON.stringify( needs ) } };\n`,
	);
}

function Files( folder ) {
	return readdirSync( folder, { recursive: true } )
		.map( ( name ) => join( folder, name ) )
		.filter( ( path ) => statSync( path ).isFile() )
		.map( ( path ) => {
			const bytes = readFileSync( path );
			const gzip = Precompressed( path ) ? bytes.length : gzipSync( bytes, { level: 9 } ).length;
			return { path: relative( folder, path ).replaceAll( "\\", "/" ), bytes, gzip };
		} );
}

const problems = [];
const results = {};

for ( const { Name, Needs, Has } of Cases ) {
	const folder = join( Work, Name );
	const project = join( folder, "project" );
	const out = join( folder, "dist" );
	MakeProject( project, `Only${ Name }`, Needs );
	process.env["CSE_PROJECT"] = project;
	delete process.env["PHYSICS_WASM_DIR"];
	console.log( `[modules] building ${ Name }…` );
	await build( { root: Core, configFile: join( Core, "vite.config.ts" ), build: { outDir: out, emptyOutDir: true }, logLevel: "warn" } );
	const files = Files( out );
	const code = files.filter( ( file ) => file.path.endsWith( ".js" ) ).map( ( file ) => file.bytes.toString( "latin1" ) ).join( "\n" );

	for ( const [ module, { Files: patterns, Text } ] of Object.entries( Markers ) ) {
		const has = Has.includes( module );
		for ( const pattern of patterns ) {
			const found = files.some( ( file ) => pattern.test( file.path ) );
			if ( found !== has ) {
				problems.push( `${ Name }: ${ has ? "no" : "a" } file matching ${ pattern } (${ module } is ${ has ? "in" : "not in" } the build)` );
			}
		}
		for ( const text of Text ) {
			if ( code.includes( text ) !== has ) {
				problems.push( `${ Name }: "${ text }" ${ has ? "missing" : "found" } (${ module } is ${ has ? "in" : "not in" } the build)` );
			}
		}
	}
	results[Name] = { modules: [ "Engine", ...Has ], ...BundleSizes( files.map( ( { path, bytes, gzip } ) => ( { path, bytes: bytes.length, gzip } ) ) ) };
}

// what a module weighs: its build's size over the core's (Sdf brings Physics: shown on its own and with it)
const core = results["Core"];
for ( const size of Object.values( results ) ) {
	size.overCoreKb = Number( ( size.kb - core.kb ).toFixed( 1 ) );
	size.overCoreGzipKb = Number( ( size.gzipKb - core.gzipKb ).toFixed( 1 ) );
}
results["Sdf"].overPhysicsGzipKb = Number( ( results["Sdf"].gzipKb - results["Physics"].gzipKb ).toFixed( 1 ) );

mkdirSync( join( Repository, "perf" ), { recursive: true } );
writeFileSync( join( Repository, "perf", "modules.json" ), `${ JSON.stringify( { date: new Date().toISOString(), results, problems }, null, "\t" ) }\n` );

const lines = [
	"| Build | engine modules | total, KB | sent, KB | over the core, KB (sent) |",
	"|---|---|---|---|---|",
	...Object.entries( results ).map( ( [ name, size ] ) => `| ${ name } | ${ size.modules.join( ", " ) } | ${ size.kb } | ${ size.gzipKb } | ${ name === "Core" ? "-" : `${ size.overCoreKb } (${ size.overCoreGzipKb })` } |` ),
];
console.log( lines.join( "\n" ) );
if ( problems.length > 0 ) {
	console.error( `[modules] FAILED:\n  ${ problems.join( "\n  " ) }` );
	process.exit( 1 );
}
console.log( "[modules] every build has only its modules' files and code" );
