// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	BundleSizes, Combine, Compare, FileKind, Gates, Hitches, Longest, LowFps,
	Mean, Median, Percentile, Precompressed, RealtimeRatio, Startup,
	Summarize,
} from "../Perf/Metrics.mjs";

describe( "perf metrics (the harness's arithmetic)", () => {
	it(
		"percentiles by nearest rank; mean and median; nothing measured is 0",
		() => {
			const values = [5, 1, 4, 2, 3];
			expect(
				[
					Percentile( values, 0.5 ),
					Percentile( values, 0.99 ),
					Percentile( values, 0 ),
				],
			).toEqual( [3, 5, 1] );
			expect( [Mean( values ), Median( values )] ).toEqual( [3, 3] );
			expect( [Percentile( [], 0.5 ), Mean( [] ), LowFps( [], 0.01 )] )
				.toEqual( [0, 0, 0] );
		},
	);

	it(
		"the 1 % low is the frame rate of the slowest 1 % of frames (at least "
			+ "one frame)",
		() => {
			const intervals = [...Array( 99 ).fill( 1 ), 10];
			expect( LowFps( intervals, 0.01 ) ).toBe( 100 );
			expect( LowFps( [2, 4], 0.001 ) ).toBe( 250 );
		},
	);

	it(
		"summarizes a window: rate, lows, frame-time percentiles, the threads' "
			+ "times",
		() => {
			const summary = Summarize(
				{
					frame: [2, 2, 2, 4],
					render: [1, 1.5],
					draws: [10, 20],
					triangles: [100, 101],
				},
				{
					logic: [0.5], csharp: [0.1], step: [0.2],
					crossings: [2, 4], crossingBytes: [1024, 2048],
				},
				{
					physics: [0.3], bodies: [7], commands: [0.5, 0.25],
					sdf: [2, 4], "phase.solve": [1, 3, 2],
				},
			);
			expect( summary ).toEqual( {
				frames: 4, fps: 400, drawFps: 400, low1: 250, low01: 250,
				frameP50: 2,
				frameP95: 4, frameP99: 4, maxFrame: 4, hitches: 0,
				renderP50: 1, renderP95: 1.5, draws: 15, triangles: 101,
				logicP50: 0.5, logicP95: 0.5, csharpP50: 0.1, stepP50: 0.2,
				physicsP50: 0.3, physicsP95: 0.3, bodies: 7, physicsRealtime: 1,
				physicsCommandsMs: 0.8, physicsSdfMs: 6, physicsSdfP95: 4,
				physicsPhases: { solve: 2 },
				crossings: 3, crossingKB: 1.5,
			} );
			expect( Summarize( {}, {}, {} ).fps ).toBe( 0 );
			// with fresh frames (a new game state), fps is theirs; drawFps the
			// loop's
			const fresh = Summarize(
				{ frame: [1, 1, 1, 1], fresh: [4] },
				{},
				{},
			);
			expect( [fresh.fps, fresh.drawFps, fresh.frames] )
				.toEqual( [250, 1000, 1] );
		},
	);

	it(
		"combines windows by median, keeps the spread; compares with the "
			+ "baseline (5 % threshold)",
		() => {
			const combined = Combine(
				[
					{ fps: 100, draws: 3 },
					{ fps: 120, draws: 3 },
					{ fps: 110, draws: 5 },
				],
			);
			expect( combined )
				.toEqual( { fps: 110, draws: 3, fpsMin: 100, fpsMax: 120 } );
			// a group of metrics: each one's median
			expect( ( Combine( [
				{ fps: 1, physicsPhases: { solve: 1, after: 5 } },
				{ fps: 1, physicsPhases: { solve: 3, after: 4 } },
				{ fps: 1, physicsPhases: { solve: 2, after: 6 } },
			] ) as { physicsPhases?: unknown; } ).physicsPhases )
				.toEqual( { solve: 2, after: 5 } );
			// the stutter numbers take the worst window, not the median one
			expect( Combine( [
				{ fps: 1, maxFrame: 3, hitches: 1, low1: 300, low01: 200 },
				{ fps: 2, maxFrame: 9, hitches: 4, low1: 100, low01: 90 },
				{ fps: 3, maxFrame: 5, hitches: 2, low1: 200, low01: 150 },
			] ) ).toEqual( {
				fps: 2, maxFrame: 9, hitches: 4, low1: 100, low01: 90,
				fpsMin: 1, fpsMax: 3,
			} );
			expect( Compare( { fps: 90 }, { fps: 100 } ) )
				.toEqual( { change: -10, regression: true } );
			expect( Compare( { fps: 97 }, { fps: 100 } ) )
				.toEqual( { change: -3, regression: false } );
			expect( Compare( { fps: 97 }, undefined ) )
				.toEqual( { change: null, regression: false } );
		},
	);

	it(
		"counts hitches (over twice the median frame), the longest frame and "
			+ "the start's numbers",
		() => {
			expect( Hitches( [ 1, 1, 1, 2, 2.5, 10 ] ) ).toBe( 2 );
			// fast frames: twice the median is still within the 600 fps budget
			expect( Hitches( [ 0.2, 0.2, 0.2, 0.5, 1.6, 1.7 ] ) ).toBe( 1 );
			expect( [ Longest( [ 3, 7, 2 ] ), Longest( [] ) ] )
				.toEqual( [ 7, 0 ] );
			expect( Startup( [ ...Array( 99 ).fill( 1 ), 40 ] ) ).toEqual( {
				frames: 100, maxFrame: 40, hitches: 1, low1: 25,
			} );
			expect( Startup( [] ) )
				.toEqual( { frames: 0, maxFrame: 0, hitches: 0, low1: 0 } );
		},
	);

	it(
		"the physics' time against the clock's: what it simulated over what "
			+ "passed; 1 when nothing was measured",
		() => {
			expect( RealtimeRatio( {
				simulatedMs: [ 16, 16 ], realMs: [ 20, 20 ],
			} ) ).toBe( 0.8 );
			expect( RealtimeRatio( {} ) ).toBe( 1 );
		},
	);

	it( "names every gate a scenario missed; none when it passes", () => {
		const targets = {
			Fps: 600, Low1: 300, Low01: 144, MaxFrameMs: 16.7,
			PhysicsRealtime: 0.98,
		};
		const passing = {
			fps: 700, low1: 400, low01: 200, maxFrame: 5,
			start: { maxFrame: 10 },
		};

		expect( Gates( passing, targets ) ).toEqual( [] );
		expect( Gates( { ...passing, start: undefined }, targets ) )
			.toEqual( [] );
		expect( Gates( {
			fps: 500, low1: 200, low01: 100, maxFrame: 20,
			start: { maxFrame: 900 },
		}, targets ) ).toEqual( [
			"fps < 600", "1% low < 300", "0.1% low < 144", "a frame > 16.7 ms",
			"a frame > 16.7 ms at start",
		] );
		expect( Gates( { ...passing, physicsRealtime: 0.9 }, targets ) )
			.toEqual( [ "physics at 0.9 of real time" ] );
		expect( Gates( { ...passing, physicsRealtime: 0.99 }, targets ) )
			.toEqual( [] );
	} );

	it( "a high average still fails when its 1% low is too far behind", () => {
		const targets = {
			Fps: 600, Low1: 300, Low1Gap: 10, Low01: 144,
			MaxFrameMs: 16.7, PhysicsRealtime: 0.98,
		};
		const result = {
			fps: 1000, low1: 990, low01: 900, maxFrame: 2,
		};

		expect( Gates( result, targets ) ).toEqual( [] );
		expect( Gates( { ...result, fps: 1024.4, low1: 1014.4 }, targets ) )
			.toEqual( [] );
		expect( Gates( { ...result, low1: 995 }, targets ) ).toEqual( [] );
		expect( Gates( { ...result, low1: 989.9 }, targets ) ).toEqual( [
			"1% low 10.1 fps below average (> 10)",
		] );
		expect( Gates( { ...result, low1: 400 }, targets ) ).toEqual( [
			"1% low 600.0 fps below average (> 10)",
		] );
		expect( Gates( { ...result, low1: 1000 }, {
			...targets, Low1Gap: 0,
		} ) ).toEqual( [] );
	} );

	it( "sums a build's files in all and by kind, in KB, maps apart", () => {
		expect( [
			FileKind( "assets/Index-1a.js" ),
			FileKind( "Worker.MJS" ),
			FileKind( "_framework/dotnet.native.wasm.gz" ),
			FileKind( "Index.css" ),
			FileKind( "index.html" ),
			FileKind( "Roboto.woff2" ),
			FileKind( "Lato.woff" ),
			FileKind( "Index.js.map" ),
			FileKind( "blueprint.json" ),
		] ).toEqual( [
			"js", "js", "wasm", "css", "html", "font", "font", "map", "other",
		] );
		expect( [ Precompressed( "a.wasm.gz" ), Precompressed( "a.wasm" ) ] )
			.toEqual( [ true, false ] );
		const sizes = BundleSizes( [
			{ path: "a.js", bytes: 2048, gzip: 512 },
			{ path: "b.js", bytes: 1024, gzip: 512 },
			{ path: "c.wasm.br", bytes: 10240, gzip: 10240 },
			{ path: "a.js.map", bytes: 4096, gzip: 1024 },
		] );

		expect( [ sizes.files, sizes.kb, sizes.gzipKb ] )
			.toEqual( [ 3, 13, 11 ] );
		const { js, wasm, other, map } = sizes.kinds;

		expect( [ js, wasm, other, map ] ).toEqual( [
			{ files: 2, kb: 3, gzipKb: 1 },
			{ files: 1, kb: 10, gzipKb: 10 },
			{ files: 0, kb: 0, gzipKb: 0 },
			{ files: 1, kb: 4, gzipKb: 1 },
		] );
	} );
} );
