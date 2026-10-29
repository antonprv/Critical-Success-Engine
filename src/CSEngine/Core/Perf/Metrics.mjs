// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// What the perf harness (Run.mjs) computes from the samples the engine's threads
// keep (Source/Engine/Diagnostics/PerfProbe.ts). Pure functions: tested in
// Tests/PerfMetrics.test.ts.

/** The value below which `fraction` of the samples lie (nearest rank). */
export function Percentile( values, fraction ) {
	if ( values.length === 0 ) {
		return 0;
	}
	const sorted = [...values].sort( ( a, b ) => a - b );
	const rank = Math.ceil( fraction * sorted.length ) - 1;
	return sorted[Math.min( sorted.length - 1, Math.max( 0, rank ) )];
}

export function Mean( values ) {
	return values.length === 0 ? 0 : values.reduce( ( a, b ) => a + b, 0 ) / values.length;
}

export function Sum( values ) {
	return ( values ?? [] ).reduce( ( a, b ) => a + b, 0 );
}

export function Median( values ) {
	return Percentile( values, 0.5 );
}

/**
 * The frame rate of the worst `fraction` of frames ("1 % low"): the frames that
 * took longest, averaged, as frames per second.
 */
export function LowFps( intervals, fraction ) {
	if ( intervals.length === 0 ) {
		return 0;
	}
	const worst = [...intervals].sort( ( a, b ) => b - a )
		.slice( 0, Math.max( 1, Math.round( intervals.length * fraction ) ) );
	return 1000 / Mean( worst );
}

/** The longest frame (0 for none): a loop, as a startup can hold more frames than a spread takes. */
export function Longest( intervals ) {
	let longest = 0;
	for ( const interval of intervals ) {
		longest = Math.max( longest, interval );
	}
	return longest;
}

/** A frame within the 600 fps budget is never a hitch, however fast the others are. */
export const HitchFloorMs = 1000 / 600;

/**
 * A hitch: a frame longer than twice the median one and over the 600 fps
 * budget (what a player feels as a stutter even when the average is high).
 */
export function Hitches( intervals ) {
	const limit = Math.max( 2 * Median( intervals ), HitchFloorMs );
	return intervals.filter( ( interval ) => interval > limit ).length;
}

/**
 * One measured window. The frame rate is that of frames showing a new game
 * state ("fresh": the draw loop may draw the same state again, faster);
 * drawFps is the draw loop's own.
 */
export function Summarize( render, logic, physics ) {
	const intervals = render.fresh ?? render.frame ?? [];
	const drawn = render.frame ?? [];
	const round = ( value, digits = 2 ) => Number( value.toFixed( digits ) );

	return {
		frames: intervals.length,
		fps: round( intervals.length === 0 ? 0 : 1000 / Mean( intervals ), 1 ),
		drawFps: round( drawn.length === 0 ? 0 : 1000 / Mean( drawn ), 1 ),
		low1: round( LowFps( intervals, 0.01 ), 1 ),
		low01: round( LowFps( intervals, 0.001 ), 1 ),
		frameP50: round( Percentile( intervals, 0.5 ), 3 ),
		frameP95: round( Percentile( intervals, 0.95 ), 3 ),
		frameP99: round( Percentile( intervals, 0.99 ), 3 ),
		maxFrame: round( Longest( intervals ), 3 ),
		hitches: Hitches( intervals ),
		renderP50: round( Percentile( render.render ?? [], 0.5 ), 3 ),
		renderP95: round( Percentile( render.render ?? [], 0.95 ), 3 ),
		draws: round( Mean( render.draws ?? [] ), 1 ),
		triangles: Math.round( Mean( render.triangles ?? [] ) ),
		logicP50: round( Percentile( logic.logic ?? [], 0.5 ), 3 ),
		logicP95: round( Percentile( logic.logic ?? [], 0.95 ), 3 ),
		csharpP50: round( Percentile( logic.csharp ?? [], 0.5 ), 3 ),
		stepP50: round( Percentile( logic.step ?? [], 0.5 ), 3 ),
		physicsP50: round( Percentile( physics.physics ?? [], 0.5 ), 3 ),
		physicsP95: round( Percentile( physics.physics ?? [], 0.95 ), 3 ),
		bodies: Math.round( Mean( physics.bodies ?? [] ) ),
		// the physics' time against the clock's: below 1 it runs slow (the
		// balls hang in the air); a stall it let go counts too
		physicsRealtime: round( RealtimeRatio( physics ), 3 ),
		// the physics worker's time outside its steps: commands and SDF chunks
		physicsCommandsMs: round( Sum( physics.commands ), 1 ),
		physicsSdfMs: round( Sum( physics.sdf ), 1 ),
		physicsSdfP95: round( Percentile( physics.sdf ?? [], 0.95 ), 3 ),
		// the physics step's parts (median ms): what to make faster
		physicsPhases: Object.fromEntries(
			Object.keys( physics )
				.filter( ( key ) => key.startsWith( "phase." ) )
				.map( ( key ) => [ key.slice( 6 ), round( Percentile( physics[key], 0.5 ), 3 ) ] ),
		),
		// a frame's crossings of the game logic thread (C# calls, streams)
		crossings: round( Mean( logic.crossings ?? [] ), 1 ),
		crossingKB: round( Mean( logic.crossingBytes ?? [] ) / 1024, 2 ),
	};
}

/** Of several windows the worst counts for these, not the median one. */
const Worst = { maxFrame: Math.max, hitches: Math.max, low1: Math.min, low01: Math.min, physicsRealtime: Math.min };

/** Simulated time over real time of the physics worker's ticks (1 when it kept up, or measured nothing). */
export function RealtimeRatio( physics ) {
	const sum = ( values ) => ( values ?? [] ).reduce( ( a, b ) => a + b, 0 );
	const real = sum( physics.realMs );
	return real > 0 ? sum( physics.simulatedMs ) / real : 1;
}

/**
 * Several windows of one scenario: the median of each metric (the worst for
 * the stutter ones: the longest frame, the most hitches, the lowest lows), and
 * the spread (min..max) of the frame rate.
 */
export function Combine( windows ) {
	const keys = Object.keys( windows[0] ?? {} );
	const result = {};

	for ( const key of keys ) {
		const values = windows.map( ( w ) => w[key] );

		// a group of metrics (the physics step's parts): each one's median
		result[key] = typeof values[0] === "object" && values[0] !== null
			? Object.fromEntries( Object.keys( values[0] ).map(
				( part ) => [ part, Median( values.map( ( v ) => v[part] ) ) ],
			) )
			: Worst[key] ? Worst[key]( ...values ) : Median( values );
	}
	const rates = windows.map( ( w ) => w.fps );
	result.fpsMin = Math.min( ...rates );
	result.fpsMax = Math.max( ...rates );
	return result;
}

/**
 * The first seconds after the loading screen goes (shaders compiling on first
 * sight, first uploads): measured, not waited out. `intervals`: the frames
 * from the moment the game started to the first measured window.
 */
export function Startup( intervals ) {
	const round = ( value, digits = 2 ) => Number( value.toFixed( digits ) );
	return {
		frames: intervals.length,
		maxFrame: round( Longest( intervals ), 3 ),
		hitches: Hitches( intervals ),
		low1: round( LowFps( intervals, 0.01 ), 1 ),
	};
}

/**
 * Checks average and low-percentile frame rates and the longest frame,
 * including startup. Returns the names of missed targets, or an empty list.
 */
export function Gates( result, targets ) {
	const missed = [];
	if ( result.fps < targets.Fps ) {
		missed.push( `fps < ${ targets.Fps }` );
	}
	if ( result.low1 < targets.Low1 ) {
		missed.push( `1% low < ${ targets.Low1 }` );
	}
	// Rates are reported to tenths: a binary rounding error at exactly ten
	// (1024.4 - 1014.4) must not turn a passing result red.
	const low1Gap = Number( ( result.fps - result.low1 ).toFixed( 1 ) );
	if ( targets.Low1Gap !== undefined && low1Gap > targets.Low1Gap ) {
		missed.push( `1% low ${ low1Gap.toFixed( 1 ) } fps below average (> ${ targets.Low1Gap })` );
	}
	if ( result.low01 < targets.Low01 ) {
		missed.push( `0.1% low < ${ targets.Low01 }` );
	}
	if ( result.maxFrame > targets.MaxFrameMs ) {
		missed.push( `a frame > ${ targets.MaxFrameMs } ms` );
	}
	if ( result.physicsRealtime !== undefined && result.physicsRealtime < targets.PhysicsRealtime ) {
		missed.push( `physics at ${ result.physicsRealtime } of real time` );
	}
	if ( result.start && result.start.maxFrame > targets.MaxFrameMs ) {
		missed.push( `a frame > ${ targets.MaxFrameMs } ms at start` );
	}
	return missed;
}

/**
 * Against the baseline: a frame rate more than `threshold` (5 % by default)
 * below it is a regression.
 */
export function Compare( current, baseline, threshold = 0.05 ) {
	if ( !baseline ) {
		return { change: null, regression: false };
	}
	const change = ( current.fps - baseline.fps ) / baseline.fps;
	return { change: Number( ( change * 100 ).toFixed( 1 ) ), regression: change < -threshold };
}

/**
 * What a file of a build is, for the size report: by its extension, a
 * precompressed copy (.gz, .br) by the file's inside it; source maps apart.
 */
export function FileKind( path ) {
	const name = path.toLowerCase().replace( /\.(gz|br)$/, "" );
	const extension = name.slice( name.lastIndexOf( "." ) + 1 );
	if ( extension === "js" || extension === "mjs" ) {
		return "js";
	}
	if ( extension === "woff" || extension === "woff2" ) {
		return "font";
	}
	return ["wasm", "css", "html", "map"].includes( extension ) ? extension : "other";
}

/** Whether a file is stored compressed already (served as it is). */
export function Precompressed( path ) {
	return /\.(gz|br)$/i.test( path );
}

/**
 * The size of a build from its files ({ path, bytes, gzip }): in all and by
 * kind, in KB (gzip: what a server that compresses sends). The totals leave
 * out the source maps: a player never downloads them.
 */
export function BundleSizes( files ) {
	const kb = ( bytes ) => Number( ( bytes / 1024 ).toFixed( 1 ) );
	const sum = ( list, key ) => list.reduce( ( total, file ) => total + file[key], 0 );
	const shipped = files.filter( ( file ) => FileKind( file.path ) !== "map" );
	/** @type {Record<string, { files: number; kb: number; gzipKb: number; }>} */
	const kinds = {};

	for ( const kind of ["js", "wasm", "css", "html", "font", "other", "map"] ) {
		const of = files.filter( ( file ) => FileKind( file.path ) === kind );
		kinds[kind] = { files: of.length, kb: kb( sum( of, "bytes" ) ), gzipKb: kb( sum( of, "gzip" ) ) };
	}
	return { files: shipped.length, kb: kb( sum( shipped, "bytes" ) ), gzipKb: kb( sum( shipped, "gzip" ) ), kinds };
}
