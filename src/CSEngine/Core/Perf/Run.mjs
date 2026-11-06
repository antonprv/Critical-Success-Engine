// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The perf harness: builds the site like `pnpm build` (with the real physics), opens each scenario's scene in
// Chromium, warms up, measures several windows and writes
// perf/results/*.json, perf/REPORT.md and (on request) perf/baseline.json at the repository root.
//
//   pnpm perf                          every scenario
//   pnpm perf -- --only coin-hunt      some of them (comma-separated ids)
//   pnpm perf -- --runs 5 --seconds 15 --warmup 5
//   pnpm perf -- --reuse               measure the existing builds (for alternating saved A/B builds)
//   pnpm perf -- --display             diagnose the ordinary display-paced loop; separate perf/display output,
//                                      no capacity-baseline comparison or update; capacity gates still reported
//   pnpm perf -- --strafe              alternate A/D every 500 ms during each window (separate perf/motion output)
//   pnpm perf -- --pacing yield        throughput (default), yield, queue, cooperative; separate experiment output
//   pnpm perf -- --update-baseline     also keep these results as the baseline
//   pnpm perf -- --params aa=off       an experiment: more of the page's switches
//   pnpm perf -- --no-screenshots      without the picture of each scenario (perf/screens/<id>.png; a scenario with a
//                                      Series also takes that many, perf/screens/<id>-<n>.png) - taken by default:
//                                      the numbers are checked against what was drawn (block O)
//   pnpm perf -- --trace               also the hitch trace: each scenario opened again under a Chromium trace, from
//                                      the start to the warm-up + 2 s; its long tasks (what ran in each thread) in the
//                                      report; --keep-traces keeps the trace in perf/traces/<id>.json (chrome://tracing)
//   PERF_CHROMIUM_PATH=/path/chrome    another browser (default: the system Chromium, else Playwright's)
//
// The numbers come from the engine itself (Source/Engine/Diagnostics/PerfProbe.ts): each thread keeps its samples,
// read here with worker.evaluate( () => __csePerf.Take() ).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { StartCpuClock } from "./CpuClock.mjs";
import { Combine, Compare, Gates, Startup, Summarize } from "./Metrics.mjs";
import { Strafe } from "./Motion.mjs";
import { AssertSamples, CollectSamples, SampleIntervalMs } from "./Sampling.mjs";
import { Pending, Scenarios, TargetFps, Targets, UncappedFlags } from "./Scenarios.mjs";
import { DescribeTasks, LongTasks, ParseTraceEvents, TraceCategories } from "./Trace.mjs";

const Core = resolve( dirname( fileURLToPath( import.meta.url ) ), ".." );
const Repository = resolve( Core, "../../.." );
/** The exact served entry points, so saved-build comparisons are auditable. */
const Builds = [];

//#region options

function Option( name, fallback ) {
	const index = process.argv.indexOf( `--${ name }` );
	return index < 0 ? fallback : process.argv[index + 1];
}

const Runs = Number( Option( "runs", "3" ) );
const Seconds = Number( Option( "seconds", "10" ) );
const Warmup = Number( Option( "warmup", "3" ) );
const Only = Option( "only", "" ).split( "," ).filter( Boolean );
const UpdateBaseline = process.argv.includes( "--update-baseline" );
/** Measure saved builds without rebuilding; absent ones are still built. */
const Reuse = process.argv.includes( "--reuse" );
/** Ordinary worker requestAnimationFrame, for diagnosing pacing rather than maximum throughput. */
const Display = process.argv.includes( "--display" );
const Moving = process.argv.includes( "--strafe" );
const Pacing = Option( "pacing", "throughput" );
if ( !["throughput", "yield", "queue", "cooperative", "pipeline", "pipeline-rhi", "pipeline-batch", "fork-fifo", "fork-sync"].includes( Pacing ) ) {
	throw new Error( "Unknown --pacing policy" );
}
if ( Display && Pacing !== "throughput" ) {
	throw new Error( "--pacing experiments require uncapped, without --display" );
}
const Diagnostic = Display || Moving || Pacing !== "throughput";
const Output = join( Repository, "perf", ...( Display ? ["display"] : [] ), ...( Moving ? ["motion"] : [] ), ...( Pacing !== "throughput" ? ["pacing", Pacing] : [] ) );
if ( Diagnostic && UpdateBaseline ) {
	throw new Error( "Diagnostic runs cannot update the uncapped capacity baseline" );
}
const Headless = process.argv.includes( "--headless" );
/** A picture of each scenario after its measurement, to see what was measured (on unless --no-screenshots). */
const Screenshots = !process.argv.includes( "--no-screenshots" );
/** The hitch trace (Trace.mjs): a second, traced opening of each scenario - its numbers are not the measured ones. */
const Tracing = process.argv.includes( "--trace" );
/** The trace files (hundreds of MB each) kept in perf/traces/ after they are read. */
const KeepTraces = process.argv.includes( "--keep-traces" );
/** A task at least this long (ms) is listed in the hitch trace. */
const LongTaskMs = 8;
/** How long the hitch trace goes on after the warm-up (a trace grows by tens of MB a second at thousands of fps). */
const TracedSeconds = 2;
/** More of the page's switches for an experiment (e.g. "aa=off"). */
const Params = Option( "params", "" );
if ( Pacing === "fork-fifo" && new URLSearchParams( Params )
	.getAll( "physicsSnapshots" ).some( ( value ) => value === "1" || value === "apply" ) ) {
	throw new Error( "fork-fifo does not support direct physics snapshots yet" );
}
if ( new URLSearchParams( Params ).has( "framePacing" ) ) {
	throw new Error( "Use --pacing instead of a framePacing query parameter" );
}
if ( Display && new URLSearchParams( Params ).has( "uncapped" ) ) {
	throw new Error( "--display cannot include an uncapped query parameter" );
}
const Viewport = { width: 1280, height: 720 };

function SceneUrl( url, scenario ) {
	return `${ url }?scene=${ scenario.Scene }${ Display ? "" : `&uncapped&framePacing=${ Pacing }` }${ Params ? `&${ Params }` : "" }`;
}


function Browser() {
	const candidates = [process.env["PERF_CHROMIUM_PATH"], "/snap/bin/chromium", "/usr/bin/chromium", "/usr/bin/google-chrome"];
	return candidates.find( ( path ) => path && existsSync( path ) );
}

//#endregion

//#region the machine

function Machine() {
	const run = ( command, args ) => {
		try {
			return execFileSync( command, args, { encoding: "utf8" } ).trim();
		} catch {
			return "";
		}
	};
	const windows = platform() === "win32";
	const powershell = ( command ) => run( "powershell", ["-NoProfile", "-Command", command] );
	// Windows: no battery (a desktop) is AC; BatteryStatus 2 is "on AC"
	const power = windows
		? powershell( "$b = Get-CimInstance Win32_Battery; if ($b) { [int]($b[0].BatteryStatus -eq 2) } else { 1 }" )
		: run( "sh", ["-c", "cat /sys/class/power_supply/*/online 2>/dev/null | head -1"] );
	return {
		cpu: cpus()[0]?.model?.trim() ?? "?",
		threads: cpus().length,
		memoryGb: Number( ( totalmem() / 2 ** 30 ).toFixed( 1 ) ),
		gpu: windows
			? powershell( "(Get-CimInstance Win32_VideoController | ForEach-Object Name) -join '; '" )
			: run( "sh", ["-c", "lspci 2>/dev/null | grep -iE 'vga|3d|display' | cut -d: -f3-"] ),
		acPower: power === "" ? null : power === "1",
		os: windows ? `Windows ${ release() }` : run( "uname", ["-sr"] ),
	};
}

/**
 * Whether the integrated GPU drew though the machine has a discrete one (a laptop with two: the numbers would be
 * the wrong GPU's).
 */
export function WrongGpu( machineGpu, renderer ) {
	const discrete = /NVIDIA|GeForce|RTX|Radeon RX/i;
	return discrete.test( machineGpu ?? "" ) && !!renderer && !discrete.test( renderer );
}

//#endregion

//#region the site

/** Builds a project (null: the Games Sample) and serves it; returns its address and a stop function. */
async function Serve( project, port ) {
	const out = join( Core, ".perf", project ? basename( project ) : "GamesSample", "dist" );
	if ( project ) {
		process.env["CSE_PROJECT"] = project;
	}
	else {
		delete process.env["CSE_PROJECT"];
	}
	delete process.env["PHYSICS_WASM_DIR"]; // the real physics, where `pnpm build` takes it from
	if ( !Reuse || !existsSync( join( out, "index.html" ) ) ) {
		await build( { root: Core, configFile: join( Core, "vite.config.ts" ), build: { outDir: out, emptyOutDir: true }, logLevel: "warn" } );
	}
	const indexSha256 = createHash( "sha256" )
		.update( readFileSync( join( out, "index.html" ) ) ).digest( "hex" );
	Builds.push( { project: project ?? "GamesSample", directory: out, indexSha256 } );
	console.log( `[perf] serving ${ out } (index SHA-256 ${ indexSha256 })` );
	const server = await preview( {
		root: Core, configFile: join( Core, "vite.config.ts" ), build: { outDir: out },
		preview: { port, host: "127.0.0.1", strictPort: true }, logLevel: "warn",
	} );
	return { url: `http://127.0.0.1:${ port }/`, stop: () => server.close() };
}

//#endregion

//#region measuring

/** Every engine thread's probe (render, game logic, physics) by name. */
async function Probes( page ) {
	const probes = {};
	for ( const worker of page.workers() ) {
		const thread = await worker.evaluate( () => globalThis.__csePerf?.Thread ?? null ).catch( () => null );
		if ( thread ) {
			probes[thread] = worker;
		}
	}
	return probes;
}

async function Take( probes, thread ) {
	return probes[thread] ? probes[thread].evaluate( () => globalThis.__csePerf.Take() ) : {};
}

/** Memory: the page's JS heap, the .NET heaps (physics, C# scripts) in MB. */
async function Memory( page, probes ) {
	const heapOf = ( worker ) => worker?.evaluate( () => globalThis.getDotnetRuntime?.( 0 )?.Module?.HEAPU8?.length ?? null ).catch( () => null ) ?? null;
	const mb = ( bytes ) => ( bytes == null ? null : Number( ( bytes / 2 ** 20 ).toFixed( 1 ) ) );
	return {
		pageHeapMb: mb( await page.evaluate( () => performance.memory?.usedJSHeapSize ?? null ) ),
		physicsWasmMb: mb( await heapOf( probes["Physics"] ) ),
		scriptsWasmMb: mb( await heapOf( probes["GameLogic"] ) ),
	};
}

/**
 * Gets into the game: once loaded, clicks Play when the start menu asks for it
 * (after a first Play the game may start by itself); done when neither the
 * loading screen nor the menu is up.
 */
async function Play( page ) {
	const layer = ( id ) => page.locator( `.cse-ui-host [data-ui="${ id }"]:not([inert])` );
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
	throw new Error( "the game did not start (loading screen or menu still up after 120 s)" );
}

/** Opens the scene with the selected pacing, gets into the game, then measures. */
async function Measure( page, url, scenario ) {
	const issues = [];
	page.removeAllListeners( "pageerror" );
	page.on( "pageerror", ( error ) => issues.push( error.message ) );
	// the workers' errors too (a renderer that fails a frame says so there)
	page.on( "console", ( message ) => {
		if ( ( message.type() === "error" || message.type() === "warning" ) && issues.length < 20 ) {
			issues.push( message.text().slice( 0, 2000 ) );
		}
	} );
	await page.goto( SceneUrl( url, scenario ) );
	await Play( page );
	const probes = await Probes( page );
	if ( !probes["Render"] ) {
		throw new Error( "the render worker's perf probe is missing" );
	}
	const active = await probes["Render"].evaluate( () => globalThis.__csePerf.Info() );
	if ( active.uncappedPacing !== ( Display ? "display" : Pacing ) ) {
		throw new Error( "The served build did not activate the requested pacing; rebuild it" );
	}
	if ( Pacing === "pipeline-batch" && active.rhiBatching !== true ) {
		throw new Error( "The served build did not activate WebGPU submission batching" );
	}
	if ( Pacing === "fork-fifo" && active.fifoStages !== true ) {
		throw new Error( "The served build did not activate the FIFO CPU stages" );
	}
	if ( Pacing === "fork-sync" && active.syncPresent !== true ) {
		throw new Error( "The served build did not activate display-synced presents" );
	}
	// from here on every frame counts: the loading screen is gone, a player is
	// looking (block O: hitches are measured, not waited out)
	const readThreads = async () => {
		const [Render, GameLogic, Physics] = await Promise.all( [
			Take( probes, "Render" ), Take( probes, "GameLogic" ), Take( probes, "Physics" ),
		] );
		return { Render, GameLogic, Physics };
	};
	await readThreads();
	/** The frames from the start of the game to the first measured window. */
	const start = [];
	const keep = ( render ) => {
		for ( const interval of render.fresh ?? render.frame ?? [] ) {
			start.push( interval );
		}
		return render;
	};
	await scenario.Act?.( page );

	const pause = ( milliseconds ) => page.waitForTimeout( milliseconds );
	let steadyRender = keep( ( await CollectSamples( Warmup * 1000, readThreads, pause ) ).Render ?? {} );
	// shaders still compiling (CSRender's SDF hulls take seconds the first
	// time, one variant after another): the windows wait until the render
	// worker has drawn steadily for three seconds in a row - but those frames
	// count in the start's numbers
	let steady = 0;

	for ( let waited = 0; waited < 120 && steady < 3; waited++ ) {
		// frames showing a new game state, as the windows count them
		const frames = ( steadyRender.fresh ?? steadyRender.frame ?? [] ).length;

		steady = frames >= 30 ? steady + 1 : 0;
		if ( steady === 0 && waited === 0 ) {
			console.log( `[perf] ${ scenario.Id }: not drawing steadily yet, waiting…` );
		}
		if ( waited === 119 ) {
			issues.push( "the render worker never drew steadily (30 frames a second, three seconds running) in 120 s" );
		}
		steadyRender = keep( ( await CollectSamples( 1000, readThreads, pause ) ).Render ?? {} );
	}
	keep( ( await CollectSamples( Warmup * 1000, readThreads, pause ) ).Render ?? {} );
	const remainder = await readThreads();
	for ( const channels of Object.values( remainder ) ) {
		AssertSamples( channels );
	}
	keep( remainder.Render );
	const sampledWindows = [];
	const measuredFrom = Date.now();
	for ( let i = 0; i < Runs; i++ ) {
		// Input runs alongside sampling; wait for both, including key release on failure.
		const [samples, motion] = await Promise.allSettled( [
			CollectSamples( Seconds * 1000, readThreads, pause ),
			Moving ? Strafe( page, Seconds * 1000 ) : Promise.resolve(),
		] );
		if ( samples.status === "rejected" ) {
			throw samples.reason;
		}
		if ( motion.status === "rejected" ) {
			throw motion.reason;
		}
		sampledWindows.push( samples.value );
	}
	const cpuClock = Clock?.Average( measuredFrom, Date.now() ) ?? null;
	// Sorting complete windows can take longer than a worker ring holds.
	// Keep it outside collection, and outside the CPU-clock interval.
	const windows = sampledWindows.map( ( samples ) => ( {
		...Summarize( samples.Render, samples.GameLogic, samples.Physics ),
		logicSamples: samples.GameLogic.logic?.length ?? 0,
		csharpSamples: samples.GameLogic.csharp?.length ?? 0,
	} ) );
	const gpu = await probes["Render"].evaluate( () => globalThis.__csePerf.Info() );
	if ( Screenshots ) {
		mkdirSync( join( Output, "screens" ), { recursive: true } );
		// a page busy every frame may not give a picture in time: the numbers still count
		await page.screenshot( { path: join( Output, "screens", `${ scenario.Id }.png` ), timeout: 10_000 } )
			.catch( ( error ) => issues.push( `no screenshot: ${ error.message.split( "\n" )[0] }` ) );
		// a series: what moves (the physics) is seen moving, frame after frame
		for ( let i = 1; i <= ( scenario.Series?.Count ?? 0 ); i++ ) {
			await page.waitForTimeout( scenario.Series.EveryMs );
			await page.screenshot( { path: join( Output, "screens", `${ scenario.Id }-${ i }.png` ), timeout: 10_000 } )
				.catch( ( error ) => issues.push( `no screenshot ${ i }: ${ error.message.split( "\n" )[0] }` ) );
		}
	}
	const result = { ...Combine( windows ), cpuClock, start: Startup( start ), ...( await Memory( page, probes ) ) };
	return { result: { ...result, missed: Gates( result, Targets ) }, windows, gpu, issues };
}

/**
 * The hitch trace of a scenario: opened again under a Chromium trace (every thread: the page, the workers, the GPU
 * process) from the start to the warm-up plus TracedSeconds; the long tasks and what ran inside them.
 */
async function TraceScenario( browser, page, url, scenario ) {
	await browser.startTracing( page, { categories: TraceCategories } );
	try {
		await page.goto( SceneUrl( url, scenario ) );
		await Play( page );
		await scenario.Act?.( page );
		await page.waitForTimeout( Warmup * 1000 );
		if ( Moving ) {
			await Strafe( page, TracedSeconds * 1000 );
		} else {
			await page.waitForTimeout( TracedSeconds * 1000 );
		}
	}
	finally {
		const buffer = await browser.stopTracing();
		mkdirSync( join( Output, "traces" ), { recursive: true } );
		writeFileSync( join( Output, "traces", `${ scenario.Id }.json` ), buffer );
	}
	// (read from the bytes: a trace may be longer than a string can be)
	const path = join( Output, "traces", `${ scenario.Id }.json` );
	const tasks = LongTasks( ParseTraceEvents( readFileSync( path ) ), LongTaskMs );
	// hundreds of MB each: kept only when asked for
	if ( !KeepTraces ) {
		rmSync( path );
	}
	return tasks;
}

//#endregion

//#region the report

function Report( machine, browserVersion, gpu, rows, flags ) {
	const mark = ( ok ) => ( ok ? "🟢" : "🔴" );
	const lines = [
		"# Performance report",
		"",
		`Measured ${ new Date().toISOString() } by \`pnpm perf\` (src/CSEngine/Core/Perf/Run.mjs). Gates in every scenario: **${ Targets.Fps } fps**, 1 % low ≥ ${ Targets.Low1 } and at most ${ Targets.Low1Gap } fps below average, 0.1 % low ≥ ${ Targets.Low01 }, no frame over ${ Targets.MaxFrameMs } ms - in the windows and from the moment the game started (block O).`,
		"",
		"## The machine",
		"",
		`- CPU: ${ machine.cpu } (${ machine.threads } threads), ${ machine.memoryGb } GB RAM; power: ${ machine.acPower === null ? "?" : machine.acPower ? "AC" : "battery" }`,
		`- GPU: ${ machine.gpu || "?" } - WebGL renderer: ${ gpu?.renderer ?? "?" }${ gpu?.gpu ? ` (${ gpu.gpu })` : "" }${ WrongGpu( machine.gpu, gpu?.gpu || gpu?.renderer ) ? " - 🔴 the integrated GPU drew, not the discrete one" : "" }`,
		`- Browser: Chromium ${ browserVersion }, ${ Headless ? "headless" : "a window" } of ${ Viewport.width }x${ Viewport.height }, flags: ${ flags.join( " " ) }`,
		`- Method: from the moment the loading screen goes, every frame is kept ("start": the warm-up of ${ Warmup } s and the wait for steady drawing, shader compiles included); then ${ Runs } windows of ${ Seconds } s: the median window for the averages, the worst one for the longest frame, the hitches and the lows; fps min..max shows the spread. A hitch is a frame over twice the median one and over the 600 fps budget (1.67 ms).`,
		`- Sampling: worker rings are drained every ${ SampleIntervalMs } ms throughout each window; saturated reads fail instead of silently dropping early frames.`,
		`- Pacing: ${ Display ? "display (ordinary worker requestAnimationFrame); diagnostic only, capacity gates above remain unchanged and do not certify display smoothness; no uncapped baseline comparison or update" : Pacing === "throughput" ? "uncapped (maximum engine throughput)" : "uncapped scheduling experiment; diagnostic only, original capacity gates remain unchanged; no capacity-baseline comparison or update" }. Frame samples measure engine draws, not confirmed monitor presentations or input-to-display latency.`,
		`- Input: ${ Moving ? "A/D strafe alternating every 500 ms in each measured window; separate output, no stationary baseline comparison or update" : "the scenario's ordinary input" }.`,
		`- Uncapped policy: ${ Pacing }. Yield: 1 ms turns without GPU spin; queue: 8 WebGPU / 3 GL completions; cooperative: both. Pipeline: game-frame lead 2 until render submission, original GPU scheduler; pipeline-rhi: lead 2 plus 8/3 completions, WebGPU event wake (GL timer fallback); pipeline-batch: pipeline with synchronous WebGPU submission batches and ordering barriers; fork-fifo: FIFO packets and separate N-1 CPU fence rings; fork-sync: one presented frame per display interval, one unanswered game tick, two GPU submissions. Throughput retains the original scheduler and limits.`,
		"",
		"## Results",
		"",
		"fps counts frames that show a new game state; \"draw loop\" is how often the renderer drew (it may draw the same state again). \"CPU clock\": the processor's clock in the windows, % of nominal (Windows' `% Processor Performance`): the quiet mode of a laptop gives the same code two results - compare runs at the same clock.",
		"",
		"| Scenario | fps | min..max | 1% low | 0.1% low | longest frame, ms | hitches | start: longest frame, ms / hitches | frame p50 / p99, ms | draw loop fps | render CPU p50, ms | logic p50, ms | CPU clock, % | crossings / KB a frame | physics step p50, ms | physics / real time | draws | triangles | vs baseline | gates |",
		"|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
	];
	for ( const { scenario, result, comparison, error } of rows ) {
		if ( error ) {
			lines.push( `| ${ scenario.Id } | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | 🔴 failed: ${ error.replaceAll( "|", "/" ) } |` );
			continue;
		}
		const change = comparison.change === null ? "new" : `${ comparison.change > 0 ? "+" : "" }${ comparison.change } %${ comparison.regression ? " 🔴 regression" : "" }`;
		const gates = result.missed.length === 0 ? mark( true ) : `${ mark( false ) } ${ result.missed.join( ", " ) }`;
		lines.push( `| ${ scenario.Id } | **${ result.fps }** | ${ result.fpsMin }..${ result.fpsMax } | ${ result.low1 } | ${ result.low01 } | ${ result.maxFrame } | ${ result.hitches } | ${ result.start.maxFrame } / ${ result.start.hitches } | ${ result.frameP50 } / ${ result.frameP99 } | ${ result.drawFps } | ${ result.renderP50 } | ${ result.logicP50 } | ${ result.cpuClock ?? "?" } | ${ result.crossings } / ${ result.crossingKB } | ${ result.physicsP50 } | ${ result.physicsRealtime } | ${ result.draws } | ${ result.triangles } | ${ change } | ${ gates } |` );
	}
	for ( const pending of Pending ) {
		lines.push( `| ${ pending.Id } | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | 🔴 not measurable yet |` );
	}
	const traced = rows.filter( ( row ) => row.trace );
	if ( traced.length > 0 ) {
		lines.push( "", "## Hitch trace", "", `Each scenario opened again under a Chromium trace (\`--trace\`), from the start to the warm-up plus ${ TracedSeconds } s: its tasks of ${ LongTaskMs } ms or more, longest first, with what took the most of each (inclusive). With --keep-traces the traces stay in perf/traces/ (chrome://tracing).`, "" );
		for ( const { scenario, trace } of traced ) {
			lines.push( `**${ scenario.Id }**`, "" );
			lines.push( ...( trace.length === 0 ? [ "- no task that long" ] : DescribeTasks( trace ).map( ( line ) => `- ${ line }` ) ), "" );
		}
	}
	lines.push( "", "## Scenarios", "" );
	for ( const { scenario } of rows ) {
		lines.push( `- **${ scenario.Id }**: ${ scenario.Description }` );
	}
	for ( const pending of Pending ) {
		lines.push( `- **${ pending.Id }** (not measured): ${ pending.Description }` );
	}
	// what was done to get there (kept by hand next to this script)
	const optimizations = join( dirname( fileURLToPath( import.meta.url ) ), "Optimizations.md" );
	if ( existsSync( optimizations ) ) {
		lines.push( "", readFileSync( optimizations, "utf8" ).trim() );
	}
	return `${ lines.join( "\n" ) }\n`;
}

//#endregion

const machine = Machine();
const Clock = StartCpuClock();
const executablePath = Browser();
const flags = [...UncappedFlags, ...( Headless ? ["--use-angle=gl"] : [] )];
const browser = await chromium.launch( { headless: Headless, args: flags, ...( executablePath ? { executablePath } : {} ) } );
const context = await browser.newContext( { viewport: Viewport, deviceScaleFactor: 1 } );
let page = await context.newPage();
const chosen = Scenarios.filter( ( s ) => Only.length === 0 || Only.includes( s.Id ) );
const baselinePath = join( Output, "baseline.json" );
const baseline = !Diagnostic && existsSync( baselinePath ) ? JSON.parse( readFileSync( baselinePath, "utf8" ) ) : {};
const rows = [];
let gpu = null;
let port = 4300;

for ( const project of [...new Set( chosen.map( ( s ) => s.Project ) )] ) {
	console.log( `[perf] ${ Reuse ? "preparing saved build of" : "building" } ${ project ?? "the Games Sample" }…` );
	const site = await Serve( project, port++ );
	for ( const scenario of chosen.filter( ( s ) => s.Project === project ) ) {
		console.log( `[perf] ${ scenario.Id }…` );
		try {
			const limit = ( Warmup + Runs * Seconds ) * 1000 + 180_000;
			const measured = await Promise.race( [
				Measure( page, site.url, scenario ),
				new Promise( ( _, reject ) => setTimeout( () => reject( new Error( `no result within ${ limit / 1000 } s (the page stopped answering)` ) ), limit ) ),
			] );
			gpu ??= measured.gpu;
			const comparison = Compare( measured.result, baseline[scenario.Id] );
			const trace = Tracing
				? await TraceScenario( browser, page, site.url, scenario ).catch( ( error ) => [
					{ thread: "the trace failed", ms: 0, atMs: 0, inside: [ { name: error.message.split( "\n" )[0], ms: 0 } ] },
				] )
				: null;
			rows.push( { scenario, ...measured, comparison, trace } );
			const { result } = measured;
			console.log( `[perf] ${ scenario.Id }: ${ result.fps } fps (1% low ${ result.low1 }, 0.1% low ${ result.low01 }, longest ${ result.maxFrame } ms, start longest ${ result.start.maxFrame } ms), render ${ result.renderP50 } ms, logic ${ result.logicP50 } ms, CPU clock ${ result.cpuClock ?? "?" } %${ result.missed.length ? ` - missed: ${ result.missed.join( ", " ) }` : "" }` );
		}
		catch ( error ) {
			rows.push( { scenario, error: error.message.split( "\n" )[0] } );
			console.error( `[perf] ${ scenario.Id } failed: ${ error.message }` );
			// a page that hung can't run the next scenario
			await page.close( { runBeforeUnload: false } ).catch( () => undefined );
			page = await context.newPage();
		}
	}
	await site.stop();
}
// (CSRender names its GPU apart from itself)
if ( WrongGpu( machine.gpu, gpu?.gpu || gpu?.renderer ) ) {
	console.error( `[perf] the integrated GPU drew (${ gpu.renderer }), not the discrete one (${ machine.gpu }): the numbers are not this machine's best` );
}
const browserVersion = browser.version();
await browser.close();
Clock?.Stop();

mkdirSync( join( Output, "results" ), { recursive: true } );
const stamp = new Date().toISOString().replaceAll( ":", "-" ).replace( /\..*/, "" );
const results = {
	date: new Date().toISOString(), machine, browser: browserVersion, gpu, flags, viewport: Viewport,
	method: { pacing: Display ? "display" : "uncapped", uncappedPacing: Pacing, input: Moving ? "strafe-500ms" : "scenario", warmupSeconds: Warmup, runs: Runs, seconds: Seconds, samplingVersion: 3, sampleIntervalMs: SampleIntervalMs, reuseBuilds: Reuse, builds: Builds }, targetFps: TargetFps, targets: Targets,
	scenarios: Object.fromEntries( rows.map( ( r ) => [r.scenario.Id, r.error ? { error: r.error } : { ...r.result, windows: r.windows, issues: r.issues, trace: r.trace }] ) ),
};
writeFileSync( join( Output, "results", `${ stamp }.json` ), `${ JSON.stringify( results, null, "\t" ) }\n` );
writeFileSync( join( Output, "results", "latest.json" ), `${ JSON.stringify( results, null, "\t" ) }\n` );
writeFileSync( join( Output, "REPORT.md" ), Report( machine, browserVersion, gpu, rows, flags ) );
if ( !Diagnostic && ( UpdateBaseline || !existsSync( baselinePath ) ) ) {
	const next = { ...baseline };
	for ( const row of rows.filter( ( r ) => !r.error ) ) {
		next[row.scenario.Id] = { fps: row.result.fps, low1: row.result.low1, low01: row.result.low01, maxFrame: row.result.maxFrame, startMaxFrame: row.result.start.maxFrame, date: results.date };
	}
	writeFileSync( baselinePath, `${ JSON.stringify( next, null, "\t" ) }\n` );
}
console.log( `[perf] report: ${ join( Output, "REPORT.md" ) }` );
process.exit( rows.some( ( r ) => r.error || r.comparison?.regression ) ? 1 : 0 );
