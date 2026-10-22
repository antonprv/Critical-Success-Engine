// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The SDF demo drawn, as a picture and the browser's log:
//
//   pnpm shoot -- out.png "scene=light&tier=mesh&renderer=csr" [--headless] [--wait=4]
//
// A window on the real GPU (WebGPU there) unless --headless (SwiftShader,
// WebGL only). Waits for the page's probe, for the mesh tier to mesh
// everything, then --wait seconds more; prints every console message and
// exits with 1 if the page failed.

import { chromium } from "playwright-core";
import { createServer } from "vite";

const [ out = "shot.png", query = "" ] = process.argv.slice( 2 ).filter( ( a ) => !a.startsWith( "--" ) );
const headless = process.argv.includes( "--headless" );
const wait = Number( process.argv.find( ( a ) => a.startsWith( "--wait=" ) )?.slice( 7 ) ?? 4 );
const server = await createServer( { configFile: new URL( "../vite.config.ts", import.meta.url ).pathname.replace( /^\/(\w:)/, "$1" ), logLevel: "warn" } );

await server.listen();
const browser = await chromium.launch( {
	headless,
	args: headless
		? [ "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist" ]
		: [ "--ignore-gpu-blocklist", "--force_high_performance_gpu" ],
} );
const page = await browser.newPage( { viewport: { width: 640, height: 480 } } );
const log = [];
let failed = false;

page.on( "console", ( message ) => log.push( `${ message.type() }: ${ message.text() }` ) );
page.on( "pageerror", ( error ) => {
	failed = true;
	log.push( `pageerror: ${ error.message }` );
} );
await page.goto( `${ server.resolvedUrls.local[0] }?${ query }` );
await page.waitForFunction( () => "sdfReady" in window || document.title.startsWith( "failed" ), null, { timeout: 120_000 } )
	.catch( () => undefined );
await page.waitForFunction( () => ( window.sdfProbe?.Pending ?? 0 ) === 0, null, { timeout: 120_000 } )
	.catch( () => log.push( "still meshing after 120 s" ) );
await page.waitForTimeout( wait * 1000 );
await page.screenshot( { path: out } );
const title = await page.title();

console.log( `title: ${ title }` );
for ( const line of log ) {
	console.log( `  ${ line }` );
}
await browser.close();
await server.close();
process.exit( failed || title.startsWith( "failed" ) ? 1 : 0 );
