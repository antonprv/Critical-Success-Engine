// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The demo page drawn on a backend, as a picture and the browser's log:
//
//   pnpm shoot -- webgl1 [out.png] [--window] [--bare] [--scene=pbr]
//
// Headless Chromium draws WebGL with SwiftShader (no WebGPU there: --window
// opens one on the real GPU). Prints what drew (the page's title) and every
// console message; exits with 1 if the page failed. --bare: WebGL1 with no
// extensions at all.

import { chromium } from "playwright-core";
import { createServer } from "vite";

const [ gpu = "auto", out = "shot.png" ] = process.argv.slice( 2 ).filter( ( a ) => !a.startsWith( "--" ) );
const windowed = process.argv.includes( "--window" );
const bare = process.argv.includes( "--bare" ) ? "&gl1ext=none" : "";
const scene = process.argv.find( ( a ) => a.startsWith( "--scene=" ) )?.slice( 8 );
const fxaa = process.argv.includes( "--fxaa" ) ? "&aa=fxaa" : "";
const server = await createServer( { configFile: new URL( "../vite.config.ts", import.meta.url ).pathname.replace( /^\/(\w:)/, "$1" ), logLevel: "warn" } );

await server.listen();
const browser = await chromium.launch( {
	headless: !windowed,
	args: windowed
		? [ "--ignore-gpu-blocklist" ]
		: [ "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist" ],
} );
const page = await browser.newPage( { viewport: { width: 640, height: 400 } } );
const log = [];

page.on( "console", ( message ) => log.push( `${ message.type() }: ${ message.text() }` ) );
page.on( "pageerror", ( error ) => log.push( `pageerror: ${ error.message }` ) );
await page.goto( `http://127.0.0.1:5191/?gpu=${ gpu }${ bare }${ fxaa }${ scene ? `&scene=${ scene }` : "" }` );
await page.waitForFunction( () => document.title.startsWith( "CSRender" ) || document.title.startsWith( "failed" ), null, { timeout: 120_000 } )
	.catch( () => undefined );
const title = await page.title();

await page.screenshot( { path: out } );
console.log( `title: ${ title }` );
for ( const line of log ) {
	console.log( `  ${ line }` );
}
await browser.close();
await server.close();
process.exit( title.startsWith( "CSRender" ) ? 0 : 1 );
