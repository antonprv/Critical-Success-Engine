// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Who allocates while a game runs: the 1 % and 0.1 % lows are mostly garbage collections (a minor GC is 1.5-2.5 ms, a
// major one 2.5 ms and more in a worker), and a frame that allocates nothing collects nothing. Opens a scenario as the
// perf harness does (the site it last built: run `pnpm perf -- --only <id>` first), gets into the game, then samples
// the allocations of the page and of every worker (DevTools' sampling heap profiler, over the browser's DevTools
// protocol) for a few seconds and prints, per thread, the functions that allocated the most - with the bytes a frame.
//
//   node Perf/Alloc.mjs coin-hunt [seconds] [--dist <site folder>]   (--dist: another build, e.g. a development one
//                                                                     with readable names and lines)

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { Scenarios, UncappedFlags } from "./Scenarios.mjs";

const Core = join( dirname( fileURLToPath( import.meta.url ) ), ".." );
const distAt = process.argv.indexOf( "--dist" );
const dist = distAt < 0 ? null : process.argv[distAt + 1];
const [ , , id = "coin-hunt", seconds = "4" ] = process.argv.filter( ( _, i ) => distAt < 0 || ( i !== distAt && i !== distAt + 1 ) );
const scenario = Scenarios.find( ( s ) => s.Id === id ) ?? ( () => {
	throw new Error( `no scenario ${ id }` );
} )();
const project = scenario.Project ? scenario.Project.split( /[\\/]/ ).pop() : "GamesSample";
const port = 4399;
const debugPort = 9339;

const server = await preview( {
	root: Core, configFile: join( Core, "vite.config.ts" ),
	build: { outDir: dist ?? join( Core, ".perf", project, "dist" ) },
	preview: { port, host: "127.0.0.1", strictPort: true }, logLevel: "warn",
} );
const browser = await chromium.launch( { headless: false, args: [ ...UncappedFlags, `--remote-debugging-port=${ debugPort }` ] } );

try {
	const page = await browser.newPage( { viewport: { width: 1280, height: 720 } } );
	await page.goto( `http://127.0.0.1:${ port }/?scene=${ scenario.Scene }&uncapped` );
	await Play( page );
	await page.waitForTimeout( 2000 );

	// the browser's DevTools protocol, flattened: one socket, a session per target (the workers among them)
	const { webSocketDebuggerUrl } = await ( await fetch( `http://127.0.0.1:${ debugPort }/json/version` ) ).json();
	const socket = new WebSocket( webSocketDebuggerUrl );
	await new Promise( ( resolve ) => socket.addEventListener( "open", resolve, { once: true } ) );
	let next = 1;
	const pending = new Map();
	socket.addEventListener( "message", ( event ) => {
		const message = JSON.parse( event.data );
		pending.get( message.id )?.( message );
	} );
	const send = ( method, params = {}, sessionId ) => new Promise( ( resolve, reject ) => {
		const id = next++;
		pending.set( id, ( m ) => ( m.error ? reject( new Error( `${ method }: ${ m.error.message }` ) ) : resolve( m.result ) ) );
		socket.send( JSON.stringify( { id, method, params, ...( sessionId ? { sessionId } : {} ) } ) );
	} );

	const { targetInfos } = await send( "Target.getTargets" );
	const targets = targetInfos.filter( ( t ) => t.type === "worker" || ( t.type === "page" && t.url.includes( `:${ port }` ) ) );
	const sessions = [];
	// the frames are counted outside the sampling: taking the probe's samples allocates in the render worker
	await Frames( page );
	for ( const target of targets ) {
		const { sessionId } = await send( "Target.attachToTarget", { targetId: target.targetId, flatten: true } );
		await send( "HeapProfiler.enable", {}, sessionId ).catch( () => undefined );
		// every 512 bytes: small per-frame garbage shows up
		await send( "HeapProfiler.startSampling", { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }, sessionId );
		sessions.push( { target, sessionId } );
	}
	await page.waitForTimeout( Number( seconds ) * 1000 );
	for ( const session of sessions ) {
		session.profile = ( await send( "HeapProfiler.stopSampling", {}, session.sessionId ) ).profile;
	}
	const frames = await Frames( page );

	console.log( `${ id }: ${ seconds } s, ${ frames } frames (${ Math.round( frames / Number( seconds ) ) } fps)` );
	for ( const { target, profile } of sessions ) {
		const totals = new Map();
		let all = 0;
		const walk = ( node, stack ) => {
			const frame = node.callFrame;
			const name = `${ frame.functionName || "(anonymous)" } ${ frame.url.split( "/" ).pop().replace( /-[\w-]{8}\.js$/, ".js" ) }:${ frame.lineNumber + 1 }`;
			const here = [ ...stack, name ].slice( -3 );
			if ( node.selfSize > 0 ) {
				const key = here.join( " < " ).split( " < " ).reverse().join( " < " );
				totals.set( key, ( totals.get( key ) ?? 0 ) + node.selfSize );
				all += node.selfSize;
			}
			for ( const child of node.children ) {
				walk( child, here );
			}
		};
		walk( profile.head, [] );
		const thread = target.type === "page" ? "page" : target.url.split( "/" ).pop().split( /[-.?]/ )[0];
		console.log( `\n== ${ thread }: ${ ( all / 1024 / Number( seconds ) ).toFixed( 0 ) } KB/s, ${ frames ? ( all / frames ).toFixed( 0 ) : "?" } B a frame` );
		for ( const [stack, bytes] of [ ...totals ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, Number( process.env["ALLOC_TOP"] ?? 12 ) ) ) {
			console.log( `  ${ ( bytes / 1024 / Number( seconds ) ).toFixed( 1 ).padStart( 8 ) } KB/s  ${ stack }` );
		}
	}
	socket.close();
}
finally {
	await browser.close();
	await server.close();
}

/** The frames the render worker drew since the last call (its perf probe's samples, taken). */
async function Frames( page ) {
	for ( const worker of page.workers() ) {
		const count = await worker.evaluate( () => {
			const probe = globalThis.__csePerf;
			if ( probe?.Thread !== "Render" ) {
				return null;
			}
			const taken = probe.Take();
			return ( taken.fresh ?? taken.frame ?? [] ).length;
		} ).catch( () => null );
		if ( count !== null ) {
			return count;
		}
	}
	return 0;
}

/** Gets into the game (as Run.mjs: Play when the menu asks, done when no loading screen or menu is up). */
async function Play( page ) {
	const layer = ( name ) => page.locator( `.cse-ui-host [data-ui="${ name }"]:not([inert])` );
	const play = page.getByRole( "button", { name: /^(Play|Resume)$/ } );
	const deadline = Date.now() + 120_000;
	while ( Date.now() < deadline ) {
		await page.waitForTimeout( 500 );
		if ( await layer( "EngineLoading" ).count() > 0 ) {
			continue;
		}
		if ( await play.isVisible() ) {
			await play.click( { timeout: 2_000 } ).catch( () => undefined );
			continue;
		}
		if ( await layer( "EnginePauseMenu" ).count() === 0 && await page.locator( ".cse-ui-host" ).count() > 0 ) {
			return;
		}
	}
	throw new Error( "the game did not start" );
}
