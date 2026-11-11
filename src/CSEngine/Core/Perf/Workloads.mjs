// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Standalone fixed-work diagnostics. Does not change the normal FPS harness.
import { build, preview } from "vite";
import { chromium } from "playwright";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { UncappedFlags } from "./Scenarios.mjs";

const core = resolve( import.meta.dirname, ".." );
const engine = resolve( core, ".." );
const vendor = join( engine, "Modules/Engine/CSRender/Vendor/three" );
const out = resolve( process.argv.slice( 2 ).find( value => !value.startsWith( "--" ) ) ?? join( tmpdir(), "cse-workloads" ) );
const only = process.argv.find( value => value.startsWith( "--only=" ) )?.slice( 7 ) ?? "all";
if ( ![ "all", "gpu", "splats", "colliders", "physics", "volumes", "mesh-sweeps" ].includes( only ) ) throw new Error( `Unknown workload: ${ only }` );
const reference = process.argv.find( value => value.startsWith( "--reference=" ) )?.slice( 12 ) ?? "HEAD";
const runtimeSources = {
	"physics-wasm": process.argv.find( value => value.startsWith( "--physics-runtime=" ) )?.slice( 18 )
		?? join( core, ".perf/PerfSuite/dist/physics-wasm" ),
	"physics-wasm-nosimd": process.argv.find( value => value.startsWith( "--scalar-runtime=" ) )?.slice( 17 )
		?? join( core, ".perf/PerfSuite/dist/physics-wasm-nosimd" ),
};
const referencePath = join( core, "Source/Workers/Physics/PhysicsWorld.reference.ts" ).replaceAll( "\\", "/" );
const referenceSource = execFileSync( "git", [ "show", `${ reference }:src/CSEngine/Core/Source/Workers/Physics/PhysicsWorld.ts` ], { cwd: core, encoding: "utf8", windowsHide: true } );
const referencePlugin = { name: "physics-reference", resolveId( id ) {
	if ( id === "physics-world-reference" ) return referencePath;
}, load( id ) {
	if ( id === referencePath ) return referenceSource;
} };
const config = {
	root: join( core, "Perf/Workloads" ), configFile: false,
	define: { __DEV__: "false" },
	oxc: { decorator: { legacy: true } },
	plugins: [ referencePlugin ],
	worker: { format: "es", plugins: () => [ referencePlugin ] },
	resolve: { alias: {
		"@cse/render": join( engine, "Modules/Engine/CSRender/Source/Index.ts" ),
		"@cse/sdf/csr": join( engine, "Modules/Engine/SDF/Source/Csr/Index.ts" ),
		"@cse/sdf": join( engine, "Modules/Engine/SDF/Source/Index.ts" ),
		"three/webgpu": join( vendor, "src/Three.WebGPU.js" ),
		"three/tsl": join( vendor, "src/Three.TSL.js" ),
		"three/src": join( vendor, "src" ),
		"three/addons": join( vendor, "examples/jsm" ),
	} },
	build: { outDir: join( core, ".perf/Workloads/dist" ), emptyOutDir: true },
	preview: { host: "127.0.0.1", port: 0, headers: {
		"Cross-Origin-Opener-Policy": "same-origin",
		"Cross-Origin-Embedder-Policy": "credentialless",
	} }, logLevel: "warn",
};

mkdirSync( out, { recursive: true } );
await build( config );
const indexSha256 = createHash( "sha256" ).update(
	readFileSync( join( core, ".perf/Workloads/dist/index.html" ) ),
).digest( "hex" );
// Copy the selected published runtimes without publishing during measurement.
const runtimeSha256 = {};
for ( const name of [ "physics-wasm", "physics-wasm-nosimd" ] ) {
	cpSync( runtimeSources[name],
		join( core, ".perf/Workloads/dist", name ), { recursive: true } );
	for ( const file of [ "dotnet.native.wasm.gz", "Physics.Integration.wasm.gz", "PhysicsBridge.wasm.gz" ] ) {
		runtimeSha256[`${ name }/${ file }`] = createHash( "sha256" )
			.update( readFileSync( join( runtimeSources[name], "_framework", file ) ) ).digest( "hex" );
	}
}
const server = await preview( config );
let browser;
const results = [];
const errors = [];

try {
	browser = await chromium.launch( { headless: false, args: UncappedFlags } );
	const OpenPage = async () => {
		const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );

		page.on( "pageerror", error => errors.push( String( error ) ) );
		page.on( "response", response => {
			if ( response.url().includes( "/physics-wasm/" ) ) console.log( `[workload] ${ response.status() } ${ response.url() }` );
		} );
		page.on( "console", message => {
			if ( message.type() === "error" ) errors.push( message.text() );
			else if ( message.text().startsWith( "[workload]" ) ) console.log( message.text() );
		} );
		await page.goto( server.resolvedUrls.local[0] );
		await page.waitForFunction( () => document.title === "Workload ready", { timeout: 60000 } );
		return page;
	};
	const page = await OpenPage();
	if ( only === "all" || only === "gpu" ) for ( const count of [ 256, 2048, 8192 ] ) {
		for ( const moving of [ false, true ] ) {
			const result = await page.evaluate(
				( args ) => window.workload.DrawLists( ...args ), [ count, moving ],
			);

			results.push( { name: `draw-lists-${ count }-${ moving ? "moving" : "still" }`, ...result } );
			console.log( JSON.stringify( results.at( -1 ) ) );
		}
	}
	if ( only === "all" || only === "gpu" ) for ( const count of [ 10000, 50000, 100000, 200000 ] ) {
		for ( const [ groups, moving, visible ] of [
			[ 1, false, true ], [ 1, true, true ],
			[ 64, false, true ], [ 1, false, false ],
		] ) {
			const name = `instances-${ count }-${ groups }-${ moving ? "moving" : "still" }-${ visible ? "visible" : "hidden" }`;
			const result = await page.evaluate(
				( args ) => window.workload.Instances( ...args ),
				[ count, groups, moving, visible ],
			);

			writeFileSync( join( out, `${ name }.png` ),
				Buffer.from( result.screenshot.split( "," )[1], "base64" ) );
			delete result.screenshot;
			results.push( { name, ...result } );
			writeFileSync( join( out, "results.json" ),
				JSON.stringify( { results, errors }, null, 2 ) + "\n" );
			console.log( `${ name }: draws=${ result.draws[0] }, loaded buffers=${ result.loaded.bufferBytes }, released=${ result.released.bufferBytes }` );
		}
	}
	if ( only === "all" || only === "splats" ) for ( const count of [ 10000, 50000, 100000, 300000 ] ) {
		for ( const spread of [ false, true ] ) {
			const result = await page.evaluate(
				( args ) => window.workload.PermanentSplats( ...args ),
				[ count, spread ],
			);

			results.push( { name: `splats-${ count }-${ spread ? "spread" : "local" }`, ...result } );
			writeFileSync( join( out, "results.json" ),
				JSON.stringify( { results, errors }, null, 2 ) + "\n" );
			console.log( `splats ${ count }, spread=${ spread }: recent=${ result.maxRecentEdits }, base=${ result.baseBytes }, hashes equal` );
		}
	}
	if ( only === "all" || only === "colliders" ) {
		const result = await page.evaluate( () => window.workload.Colliders() );

		results.push( { name: "sdf-collider-replay", ...result } );
		console.log( JSON.stringify( results.at( -1 ) ) );
	}
	if ( only === "all" || only === "volumes" ) {
		const result = await page.evaluate( () => window.workload.VolumeUploads() );

		results.push( { name: "sdf-volume-uploads", ...result } );
		console.log( JSON.stringify( results.at( -1 ) ) );
	}
	if ( only === "all" || only === "physics" || only === "mesh-sweeps" ) {
		const result = await page.evaluate( () => window.workload.MeshSweeps() );

		results.push( { name: "closest-mesh-sweeps", ...result } );
		console.log( JSON.stringify( results.at( -1 ) ) );
	}
	if ( only === "all" || only === "physics" ) {
		let staticFailed = false;

		for ( const [ count, mode ] of [ [ 1000, "static" ], [ 5000, "static" ], [ 10000, "static" ], [ 50000, "static" ],
			[ 200000, "static" ], [ 10000, "sleeping" ], [ 10000, "awake" ], [ 10000, "kinematic" ] ] ) {
			if ( staticFailed && mode === "static" ) {
				results.push( { name: `physics-${ count }-${ mode }`, skipped: true,
					reason: "A smaller static population failed" } );
				continue;
			}
			let result;

			try {
				result = await page.evaluate( args => window.workload.Bodies( ...args ), [ count, mode ] );
			} catch ( error ) {
				result = { count, mode, failed: true, failure: String( error ) };
			}

			results.push( { name: `physics-${ count }-${ mode }`, ...result } );
			console.log( JSON.stringify( results.at( -1 ) ) );
			if ( result.failed && mode === "static" ) staticFailed = true;
		}
	}
	if ( errors.length ) throw new Error( errors.join( "\n" ) );
} catch ( error ) {
	errors.push( `Runner: ${ String( error ).slice( 0, 1000 ) }` );
	throw error;
} finally {
	writeFileSync( join( out, "results.json" ),
		JSON.stringify( { method: { only, reference, indexSha256, runtimeSources, runtimeSha256, cpuClock: null,
			timing: "Diagnostic only; fixed work counts, no clock-qualified timing comparison" }, results, errors }, null, 2 ) + "\n" );
	await browser?.close();
	await new Promise( resolveClose => server.httpServer.close( resolveClose ) );
}
if ( errors.length || results.some( result => result.failed || result.skipped ) ) process.exitCode = 1;
