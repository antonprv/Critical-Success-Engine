// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The profiler from the command line: records a scenario of the perf stand the way a developer would with the console
// (a Test build: `~`, Trace.Start ... Trace.Stop) and what only DevTools sees (every thread's garbage collections and
// what was allocated where: HostProfile.mjs over the browser's DevTools protocol), saves the .csetrace for the
// Profiler program and prints what it says: the frames, the worst 1 % and 0.1 % with what took their time, the
// timers, collections, recorded waits and inferred idle gaps, growth, errors.
//
//   pnpm perf:profile <scenario> [--seconds 4] [--warmup 3] [--reuse] [--params "aa=off"]
//   pnpm perf:profile --read <file.csetrace> [--symbols <folder>]: analyze an existing recording
//     --reuse: the Test build of the last run (no rebuild)
//     --dev: a Dev build instead (readable: the allocation sites name their functions and lines)
//     --alloc: also where the collected memory was allocated (DevTools' heap sampler; it slows the page several times)
//     --cpu: also what a thread's slow calls spent their time on (DevTools' CPU sampler; with --dev for the names):
//       --cpu-thread Render, --cpu-root Draw (the function whose calls are timed), --cpu-slow 4 (ms), --cpu-us 100
//       (the sampling interval); each thread's profile saved next to the trace (.cpuprofile: DevTools opens it too)
//     --symbols <folder>: resolve sampled CPU and allocation sites using that build's source maps
//     --gpu: also the longest events of Chromium's GPU process (its "gpu" and "dawn" trace: pipelines made, shaders
//       compiled, submits) - what a frame waiting on the GPU waited for; --gpu-ms 20: the shortest shown
//     --gpu-time: the GPU's own time of each frame, a "gpu" span on the render thread (r.GpuTime 1)
//     --display: ordinary display pacing instead of uncapped
//     --strafe: alternate A/D every 500 ms while recording (Coin Hunt's follow camera moves too)
//     --startup: record from console availability, before Play/loading completes (not browser navigation)
//     --pacing throughput|yield|queue|cooperative: an explicit uncapped experiment

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { CpuProfiles, SlowCalls } from "./CpuProfile.mjs";
import { HostProfile } from "./HostProfile.mjs";
import { ThreadNames } from "./Trace.mjs";
import { Scenarios, UncappedFlags } from "./Scenarios.mjs";
import { Strafe } from "./Motion.mjs";

const Core = join( fileURLToPath( new URL( ".", import.meta.url ) ), ".." );
const jiti = createJiti( import.meta.url );

/** A command line option's value. */
export function Option( args, name, fallback ) {
	const at = args.indexOf( `--${ name }` );
	return at < 0 ? fallback : args[at + 1];
}

/** Console UI is lazy; early startup keys can precede its listener. */
async function OpenConsole( page ) {
	const input = page.locator( ".cse-ui-host [data-ui=\"EngineConsole\"] .dev-console__text" );
	const until = Date.now() + 30_000;

	while ( Date.now() < until ) {
		if ( await input.isVisible() ) {
			if ( !await page.locator( ".dev-console--open" ).isVisible() ) {
				await page.keyboard.press( "Backquote" );
			}
			return input;
		}
		await page.keyboard.press( "Backquote" );
		await input.waitFor( { state: "visible", timeout: 250 } ).catch( () => undefined );
	}
	throw new Error( "The developer console was not available within 30 seconds" );
}

async function VerifyPacing( page, expected ) {
	for ( const worker of page.workers() ) {
		const info = await worker.evaluate( () => globalThis.__csePerf?.Thread === "Render"
			? globalThis.__csePerf.Info() : null ).catch( () => null );
		if ( info ) {
			if ( info.uncappedPacing !== expected ) {
				throw new Error( "The served build has a different pacing policy; rebuild it" );
			}
			if ( expected === "pipeline-batch" && info.rhiBatching !== true ) {
				throw new Error( "The served build did not activate WebGPU submission batching" );
			}
			if ( expected === "fork-fifo" && info.fifoStages !== true ) {
				throw new Error( "The served build did not activate the FIFO CPU stages" );
			}
			if ( expected === "fork-sync" && info.syncPresent !== true ) {
				throw new Error( "The served build did not activate display-synced presents" );
			}
			console.log( `[profile] served pacing=${ info.uncappedPacing }` );
			return;
		}
	}
	throw new Error( "The render worker's pacing probe is missing" );
}

/** Read a build's private source maps; leave the original locations when absent. */
async function LoadSymbols( path ) {
	if ( !path ) {
		return null;
	}
	const { SymbolTable } = await jiti.import( "../../Programs/Profiler/Source/Symbols.ts" );
	const maps = new Map();

	for ( const entry of readdirSync( path, { recursive: true, withFileTypes: true } ) ) {
		if ( entry.isFile() && entry.name.endsWith( ".map" ) ) {
			const file = join( entry.parentPath, entry.name );

			maps.set( file, readFileSync( file, "utf8" ) );
		}
	}
	const symbols = new SymbolTable( maps );

	console.log( `-- symbols: ${ symbols.Count } maps from ${ path }` );
	return symbols;
}

/** Read a trace without starting a browser, using the same analyzer as the UI. */
async function ReadReport( path ) {
	const { DecodeTrace } = await jiti.import( "../Source/Engine/Diagnostics/CseTrace.ts" );
	const { Analyze } = await jiti.import( "../Source/Engine/Diagnostics/TraceAnalysis.ts" );

	return Analyze( DecodeTrace( new Uint8Array( readFileSync( path ) ) ) );
}

/**
 * Electron's debugger and contentTracing, as HostProfile expects them, over one DevTools socket of the browser: the
 * page and its workers as flattened sessions, the trace written to a file as Electron's is.
 */
export function DevToolsHost( socket, pageSession ) {
	let next = 1;
	const pending = new Map();
	const listeners = [];
	const traceEvents = [];
	let traced = null;
	socket.addEventListener( "message", ( event ) => {
		const message = JSON.parse( String( event.data ) );
		if ( message.id ) {
			pending.get( message.id )?.( message );
			pending.delete( message.id );
			return;
		}
		if ( message.method === "Tracing.dataCollected" ) {
			traceEvents.push( ...message.params.value );
		}
		else if ( message.method === "Tracing.tracingComplete" ) {
			traced?.();
		}
		else if ( message.sessionId === pageSession || message.method === "Target.attachedToTarget" || message.method === "Target.detachedFromTarget" ) {
			for ( const listener of listeners ) {
				listener( {}, message.method, message.params );
			}
		}
	} );
	const send = ( method, params = {}, sessionId = undefined ) => new Promise( ( resolve, reject ) => {
		const id = next++;
		pending.set( id, ( m ) => ( m.error ? reject( new Error( `${ method }: ${ m.error.message }` ) ) : resolve( m.result ) ) );
		socket.send( JSON.stringify( { id, method, params, ...( sessionId ? { sessionId } : {} ) } ) );
	} );
	let attached = false;
	return {
		debugger: {
			isAttached: () => attached,
			attach: () => {
				attached = true;
			},
			on: ( _event, listener ) => listeners.push( listener ),
			// no session: the page's own
			sendCommand: ( method, params, session ) => send( method, params, session ?? pageSession ),
		},
		tracing: {
			startRecording: ( { included_categories, excluded_categories } ) => {
				traceEvents.length = 0;
				return send( "Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: included_categories, excludedCategories: excluded_categories } } );
			},
			stopRecording: async () => {
				const done = new Promise( ( resolve ) => {
					traced = resolve;
				} );
				await send( "Tracing.end" );
				await done;
				const path = join( tmpdir(), `cse-profile-${ process.pid }.json` );
				writeFileSync( path, JSON.stringify( { traceEvents } ) );
				return path;
			},
		},
		send,
	};
}

/** What a report says, as lines for the terminal. */
export function Lines( report, file, symbols = null, cpuFrame = null ) {
	const s = report.Summary;
	const ms = ( value ) => value.toFixed( 2 );
	const resolveSite = ( site ) => symbols?.ResolveSite( site ) ?? site;
	const lines = [
		`== ${ report.Title }: ${ ( report.DurationMs / 1000 ).toFixed( 1 ) } s, ${ s.Frames } frames`,
		`   avg ${ s.AverageFps.toFixed( 0 ) } fps (${ ms( s.AverageMs ) } ms)  1% low ${ s.Low1Fps.toFixed( 0 ) }  0.1% low ${ s.Low01Fps.toFixed( 0 ) }  longest ${ ms( s.LongestMs ) } ms  hitches ${ s.Hitches }`,
		"-- the worst frames (0.1 % first) and what took their time",
		...[...report.Drops].sort( ( a, b ) => b.Frame.Ms - a.Frame.Ms ).slice( 0, 12 )
			.flatMap( ( drop ) => {
				const heading = `   ${ drop.Level.padEnd( 4 ) } #${ drop.Frame.Index } ${ ms( drop.Frame.Ms ) } ms at ${ ms( drop.Frame.Start ) }: ${ drop.Causes.join( "; " ) || "-" }`;
				const nodes = cpuFrame?.( report, drop.Frame );
				if ( !nodes ) return [heading, "      CPU samples unavailable (no confirmed clock or profile)"];
				const top = nodes.filter( ( node ) => node.SelfMs > 0 ).sort( ( a, b ) => b.SelfMs - a.SelfMs ).slice( 0, 5 );
				return [heading, ...( top.length ? top.map( ( node ) => {
					const name = node.Name || "(anonymous)";
					const site = node.Url ? `${ name } ${ node.Url }:${ node.Line }:${ node.Column }` : name;
					return `      sampled ${ node.Thread } ${ resolveSite( site ) } self ${ ms( node.SelfMs ) } ms (coverage may be partial)`;
				} ) : ["      no overlapping CPU samples"] )];
			} ),
		"-- timers (most time first)",
		...report.Timers.slice( 0, 12 ).map( ( t ) => `   ${ t.Thread.padEnd( 10 ) } ${ t.Name.padEnd( 18 ) } ${ String( t.Count ).padStart( 7 ) }x  avg ${ t.AverageMs.toFixed( 3 ) }  max ${ ms( t.MaxMs ) }  total ${ ms( t.TotalMs ) } ms` ),
		"-- CPU call tree (sampled estimates over the whole recording, not exact calls)",
		...report.Cpu.map( ( node ) => {
			const name = node.Name || "(anonymous)";
			const site = node.Url ? `${ name } ${ node.Url }:${ node.Line }:${ node.Column }` : name;

			return `   ${ node.Thread } ${ "| ".repeat( node.Depth ) }${ resolveSite( site ) }  self ${ ms( node.SelfMs ) } ms  inclusive ${ ms( node.TotalMs ) } ms  samples ${ node.Samples }`;
		} ),
		`-- garbage collections: ${ report.Gc.length }, ${ ms( report.Gc.reduce( ( sum, gc ) => sum + gc.Ms, 0 ) ) } ms paused, longest ${ ms( Math.max( 0, ...report.Gc.map( ( gc ) => gc.Ms ) ) ) } ms`,
		...Object.entries( Object.groupBy( report.Gc, ( gc ) => `${ gc.Thread } ${ gc.Kind }` ) )
			.map( ( [key, list] ) => `   ${ key.padEnd( 18 ) } ${ list.length }x  ${ ms( list.reduce( ( sum, gc ) => sum + gc.Ms, 0 ) ) } ms` ),
		"-- where the collected memory was allocated",
		...[...report.Collected].sort( ( a, b ) => b.Bytes - a.Bytes ).slice( 0, Number( process.env["PROFILE_SITES"] ?? 16 ) ).map( ( site ) => `   ${ site.Thread.padEnd( 10 ) } ${ ( site.Bytes / 1024 ).toFixed( 0 ).padStart( 7 ) } KB  ${ resolveSite( site.Site ) }` ),
		`-- page resource timing: ${ report.Resources ? `${ report.Resources.length } buffered entries` : "unavailable in this trace" } (may omit workers or overflow; includes startup)`,
		...[...( report.Resources ?? [] )].sort( ( a, b ) => ( b.Ms ?? -1 ) - ( a.Ms ?? -1 ) ).map( ( resource ) => `   ${ resource.Ms === null ? "  unknown" : ms( resource.Ms ).padStart( 9 ) } ms  ${ resource.TransferBytes } transferred / ${ resource.DecodedBytes } decoded bytes  ${ resource.Initiator }  ${ resource.Url }` ),
		`-- recorded waits and inferred idle gaps: ${ report.Stalls.length }`,
		...[...report.Stalls].sort( ( a, b ) => b.Ms - a.Ms ).slice( 0, 6 ).map( ( stall ) => `   ${ stall.Thread.padEnd( 10 ) } ${ ms( stall.Ms ) } ms at ${ ms( stall.Start ) } (${ stall.Reason })` ),
		`-- only grew: ${ report.Leaks.length }`,
		...report.Leaks.map( ( leak ) => `   ${ leak.Thread } ${ leak.Name }: ${ leak.From } -> ${ leak.To } (${ leak.PerSecond.toFixed( 0 ) }/s)` ),
		`-- errors: ${ report.Errors.length }`,
		...report.Errors.slice( 0, 5 ).map( ( error ) => `   ${ error.Thread }: ${ error.Message.split( "\n" )[0] }` ),
		`-- saved: ${ file } (open it in the Profiler)`,
	];
	return lines;
}

async function Main( args ) {
	const savedFile = Option( args, "read", "" );
	const { CpuFrame } = await jiti.import( "../Source/Engine/Diagnostics/TraceAnalysis.ts" );

	if ( savedFile ) {
		const report = await ReadReport( savedFile );
		const symbols = await LoadSymbols( Option( args, "symbols", "" ) );

		for ( const line of Lines( report, savedFile, symbols, CpuFrame ) ) {
			console.log( line );
		}
		return 0;
	}
	const id = args.find( ( arg ) => !arg.startsWith( "--" ) && !args[args.indexOf( arg ) - 1]?.startsWith( "--" ) );
	const scenario = Scenarios.find( ( s ) => s.Id === id );
	if ( !scenario ) {
		console.log( `usage: pnpm perf:profile <scenario> [--seconds 4] [--warmup 3] [--reuse]\n  scenarios: ${ Scenarios.map( ( s ) => s.Id ).join( ", " ) }` );
		return 2;
	}
	const seconds = Number( Option( args, "seconds", "4" ) );
	const warmup = Number( Option( args, "warmup", "3" ) );
	const params = Option( args, "params", "" );
	const display = args.includes( "--display" );
	const pacing = Option( args, "pacing", "throughput" );
	if ( !["throughput", "yield", "queue", "cooperative", "pipeline", "pipeline-rhi", "pipeline-batch", "fork-fifo", "fork-sync"].includes( pacing )
		|| ( display && pacing !== "throughput" ) ) {
		throw new Error( "Select an uncapped pacing policy, or --display alone" );
	}
	if ( new URLSearchParams( params ).has( "framePacing" ) ) {
		throw new Error( "Use --pacing instead of a framePacing query parameter" );
	}
	if ( pacing === "fork-fifo" && new URLSearchParams( params )
		.getAll( "physicsSnapshots" ).some( ( value ) => value === "1" || value === "apply" ) ) {
		throw new Error( "fork-fifo does not support direct physics snapshots yet" );
	}
	const startup = args.includes( "--startup" );
	if ( display && new URLSearchParams( params ).has( "uncapped" ) ) {
		throw new Error( "--display cannot include an uncapped query parameter" );
	}
	console.log( `[profile] pacing=${ display ? "display" : pacing }, input=${ args.includes( "--strafe" ) ? "strafe-500ms" : "scenario" }` );
	const project = scenario.Project ? basename( scenario.Project ) : "GamesSample";
	const mode = args.includes( "--dev" ) ? "development" : "test";
	const out = join( Core, ".perf", project, `dist-${ mode }` );
	if ( scenario.Project ) {
		process.env["CSE_PROJECT"] = scenario.Project;
	}
	if ( !args.includes( "--reuse" ) || !existsSync( join( out, "index.html" ) ) ) {
		console.log( `[profile] building ${ project } (${ mode }: the console is there)…` );
		// (--dev: not minified either, so a site's line is the code's)
		await build( { root: Core, configFile: join( Core, "vite.config.ts" ), mode, build: { outDir: out, emptyOutDir: true, ...mode === "development" ? { minify: false } : {} }, logLevel: "warn" } );
	}
	const port = 4398;
	const server = await preview( { root: Core, configFile: join( Core, "vite.config.ts" ), mode, build: { outDir: out }, preview: { port, host: "127.0.0.1", strictPort: true }, logLevel: "warn" } );
	const debugPort = 9338;
	const browser = await chromium.launch( { headless: false, args: [...UncappedFlags, `--remote-debugging-port=${ debugPort }`] } );
	try {
		const page = await ( await browser.newContext( { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } ) ).newPage();
		// the console's host half (what the desktop shell's preload offers): DevTools' collections and allocations
		await page.addInitScript( () => {
			window.cseDesktop = { Profiler: {
				StartHostTrace: () => window.__cseHostStart(),
				StopHostTrace: ( sync ) => window.__cseHostStop( sync ),
				CollectGarbage: () => window.__cseHostGc(),
			} };
		} );
		const { webSocketDebuggerUrl } = await ( await fetch( `http://127.0.0.1:${ debugPort }/json/version` ) ).json();
		const socket = new WebSocket( webSocketDebuggerUrl );
		await new Promise( ( resolve ) => socket.addEventListener( "open", resolve, { once: true } ) );
		let host = null;
		let cpu = null;
		let cpuProfiles = [];
		await page.exposeFunction( "__cseHostStart", async () => {
			await host.Start();
			await cpu?.Start();
		} );
		await page.exposeFunction( "__cseHostStop", async ( sync ) => {
			cpuProfiles = await cpu?.Stop() ?? [];
			const trace = await host.Stop( sync.SyncEpoch, sync.Started );
			return cpuProfiles.length > 0 ? { ...trace, Cpu: cpuProfiles } : trace;
		} );
		await page.exposeFunction( "__cseHostGc", async () => host.CollectGarbage() );
		await page.goto( `http://127.0.0.1:${ port }/?scene=${ scenario.Scene }${ display ? "" : `&uncapped&framePacing=${ pacing }` }${ params ? `&${ params }` : "" }` );
		// the page's target, as a flattened session: its workers attach under it
		const probe = DevToolsHost( socket, null );
		const { targetInfos } = await probe.send( "Target.getTargets" );
		const target = targetInfos.find( ( t ) => t.type === "page" && t.url.includes( `:${ port }` ) );
		const { sessionId } = await probe.send( "Target.attachToTarget", { targetId: target.targetId, flatten: true } );
		const devtools = DevToolsHost( socket, sessionId );
		host = new HostProfile( { debugger: devtools.debugger }, devtools.tracing, args.includes( "--alloc" ), args.includes( "--gpu" ) ? GpuCategories : [] );
		if ( args.includes( "--cpu" ) ) {
			cpu = new CpuProfiles( devtools.debugger, () => host.Threads(), Number( Option( args, "cpu-us", "100" ) ) );
		}
		if ( !startup ) {
			await Play( page );
			await VerifyPacing( page, display ? "display" : pacing );
			await page.waitForTimeout( warmup * 1000 );
		}
		const input = await OpenConsole( page );
		// the GPU's time of each frame ("gpu" spans: WebGPU's timestamp queries)
		if ( args.includes( "--gpu-time" ) ) {
			await input.fill( "r.GpuTime 1" );
			await page.keyboard.press( "Enter" );
		}
		await input.fill( "Trace.Start" );
		await page.keyboard.press( "Enter" );
		await page.keyboard.press( "Backquote" ); // closed while it records: the console is not what is measured
		if ( startup ) {
			await Play( page );
			await VerifyPacing( page, display ? "display" : pacing );
			console.log( `[profile] Play completed at epoch ms ${ await page.evaluate( () => performance.timeOrigin + performance.now() ) }` );
			await page.waitForTimeout( warmup * 1000 );
		}
		if ( args.includes( "--strafe" ) ) {
			await Strafe( page, seconds * 1000 );
		} else {
			await page.waitForTimeout( seconds * 1000 );
		}
		await OpenConsole( page );
		await input.fill( "Trace.Stop" );
		await page.keyboard.press( "Enter" );
		const saved = page.locator( ".dev-console__line", { hasText: / Saved to / } ).last();
		await saved.waitFor( { timeout: 120_000 } );
		const file = ( await saved.textContent() ).replace( /^.* Saved to /u, "" ).trim();
		const report = await ReadReport( file );
		const symbols = await LoadSymbols( Option( args, "symbols", mode === "development" ? out : "" ) );
		for ( const line of Lines( report, file, symbols, CpuFrame ) ) {
			console.log( line );
		}
		for ( const line of GpuLines( host.Events, 20, Number( Option( args, "gpu-ms", "20" ) ) ) ) {
			console.log( line );
		}
		const thread = Option( args, "cpu-thread", "Render" );
		const root = Option( args, "cpu-root", "Draw" );
		const slowMs = Number( Option( args, "cpu-slow", "4" ) );
		for ( const { Thread, Profile } of cpuProfiles ) {
			writeFileSync( file.replace( /\.csetrace$/u, `.${ Thread }.cpuprofile` ), JSON.stringify( Profile ) );
		}
		for ( const { Profile } of cpuProfiles.filter( ( p ) => p.Thread === thread ) ) {
			const slow = SlowCalls( Profile, root, slowMs );
			console.log( `-- ${ thread }: ${ slow.Slow } of ${ slow.Calls } calls of ${ root } took ${ slowMs } ms or more (${ slow.Ms.toFixed( 1 ) } ms, longest ${ slow.Longest.toFixed( 2 ) }); their self time:` );
			for ( const site of slow.Sites ) {
				console.log( `   ${ site.Ms.toFixed( 2 ).padStart( 8 ) } ms  ${ symbols?.ResolveSite( site.Site ) ?? site.Site }` );
			}
		}
		socket.close();
		return 0;
	}
	finally {
		await browser.close();
		await server.close();
	}
}

/** Chromium's trace of the GPU process: the commands it ran, Dawn's pipelines and shader compiles. */
const GpuCategories = [ "gpu", "gpu.dawn", "dawn", "disabled-by-default-gpu.dawn", "disabled-by-default-dawn", "disabled-by-default-gpu.service" ];

/**
 * The longest events of the GPU process (outermost ones only, 20 ms or more), longest first - what the page's frames
 * waited for when the GPU was busy.
 */
export function GpuLines( events, top = 20, minMs = 20 ) {
	if ( events.length === 0 ) {
		return [];
	}
	const names = ThreadNames( events );
	const gpu = new Set( events.filter( ( e ) => e.ph === "M" && e.name === "process_name" && /GPU/i.test( e.args?.name ?? "" ) ).map( ( e ) => e.pid ) );
	const long = events.filter( ( e ) => gpu.has( e.pid ) && e.ph === "X" && ( e.dur ?? 0 ) >= minMs * 1000 );
	// a long event inside another long one is part of it
	const outer = long.filter( ( e ) => !long.some( ( o ) => o !== e && o.tid === e.tid && o.ts <= e.ts && o.ts + o.dur >= e.ts + e.dur && o.dur > e.dur ) );
	// what took its time: the events within it of 5 ms or more, by name (summed), longest first
	const parts = events.filter( ( e ) => gpu.has( e.pid ) && e.ph === "X" && ( e.dur ?? 0 ) >= 5_000 );
	const inner = ( e ) => {
		const sums = new Map();
		for ( const i of parts ) {
			if ( i !== e && i.tid === e.tid && i.ts >= e.ts && i.ts + i.dur <= e.ts + e.dur ) {
				const name = i.args?.label ? `${ i.name } (${ i.args.label })` : i.name;
				sums.set( name, ( sums.get( name ) ?? [ 0, 0 ] ).map( ( v, k ) => v + ( k === 0 ? i.dur / 1000 : 1 ) ) );
			}
		}
		return [ ...sums ].sort( ( a, b ) => b[1][0] - a[1][0] ).slice( 0, 8 ).map( ( [ name, [ ms, n ] ] ) => `${ name } ${ ms.toFixed( 0 ) }${ n > 1 ? `x${ n }` : "" }` ).join( ", " );
	};
	return [
		`-- GPU process: ${ outer.length } events of ${ minMs } ms or more (longest first; inside: the longest parts, ms)`,
		...outer.sort( ( a, b ) => b.dur - a.dur ).slice( 0, top ).map( ( e ) => `   ${ ( e.dur / 1000 ).toFixed( 1 ).padStart( 8 ) } ms  ${ e.name }  [${ names.get( `${ e.pid }:${ e.tid }` ) ?? e.tid }]  ${ inner( e ) }` ),
	];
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

if ( process.argv[1] === fileURLToPath( import.meta.url ) ) {
	process.exitCode = await Main( process.argv.slice( 2 ) );
}
