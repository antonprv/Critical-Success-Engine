// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	FpsBuckets,
	HitchFloorMs,
	SummarizeFrames,
} from "../Source/Engine/Diagnostics/FrameStats";
import {
	DecodeTrace,
	EncodeTrace,
	type CseTraceFile,
} from "../Source/Engine/Diagnostics/CseTrace";
import { Encode } from "@cse/datastream";

describe( "SummarizeFrames", () => {
	it(
		"measures as the perf stand: averages, the worst 1 % and 0.1 %, "
			+ "hitches",
		() => {
		// 998 frames of 1 ms, one of 10 ms, one of 20 ms
			const intervals = [
				...Array.from( { length: 998 }, () => 1 ),
				10,
				20,
			];
			const summary = SummarizeFrames( intervals );

			expect( summary.Frames ).toBe( 1000 );
			expect( summary.DurationMs ).toBe( 1028 );
			expect( summary.AverageMs ).toBeCloseTo( 1.028 );
			expect( summary.AverageFps ).toBeCloseTo( 1000 / 1.028 );
			// the worst 1 %: 10 frames (20, 10 and eight of 1 ms)
			expect( summary.Low1Fps ).toBeCloseTo( 1000 / 3.8 );
			expect( summary.Low1Ms ).toBe( 1 );
			expect( summary.Low01Fps ).toBe( 50 );
			expect( summary.Low01Ms ).toBe( 20 );
			expect( summary.LongestMs ).toBe( 20 );
			expect( summary.HitchMs ).toBe( 2 );
			expect( summary.Hitches ).toBe( 2 );
		},
	);

	it( "never counts a frame within the 600 fps budget as a hitch", () => {
		const summary = SummarizeFrames( [0.5, 0.5, 0.5, 1.6, 1.7] );

		expect( summary.HitchMs ).toBe( HitchFloorMs );
		expect( summary.Hitches ).toBe( 1 );
	} );

	it( "takes twice the median as the hitch line when frames are slow", () => {
		const summary = SummarizeFrames( [10, 10, 10, 25, 30] );

		expect( summary.HitchMs ).toBe( 20 );
		expect( summary.Hitches ).toBe( 2 );
		expect( SummarizeFrames( [30, 30] ).Hitches ).toBe( 0 );
	} );

	it( "is all zeros for no frames", () => {
		expect( SummarizeFrames( [] ) )
			.toMatchObject(
				{ Frames: 0, AverageFps: 0, Low1Fps: 0, Hitches: 0 },
			);
	} );
} );

describe( "FpsBuckets", () => {
	it( "spreads the time over bands of frame rates", () => {
		const buckets = FpsBuckets( [1, 1, 10, 50], [0, 30, 120] );

		expect(
			buckets.map( ( band ) => [band.FromFps, band.ToFps, band.Frames] ),
		).toEqual( [
			[0, 30, 1], [30, 120, 1], [120, Infinity, 2],
		] );
		expect( buckets[0]!.TimePercent ).toBeCloseTo( 100 * 50 / 62 );
		expect( FpsBuckets( [] ).every( ( band ) => band.TimePercent === 0 ) )
			.toBe( true );
	} );
} );

describe( "the .csetrace file", () => {
	const File = (): CseTraceFile => ( {
		Format: 1,
		Kind: "csetrace",
		Title: "Coin Hunt",
		Started: 1000,
		Ended: 2000,
		Threads: [
			{
				Thread: "Render",
				Names: ["Frame"],
				Events: Float64Array.of( 2, 0, 1500.25, 1.5 ),
				Truncated: false,
			},
		],
		Bookmarks: [{ At: 1200, Name: "Boss" }],
		Host: { Gc: [], Collected: [] },
	} );

	it(
		"is readable JSON in a dev build and binary in a release one, and "
			+ "reads back either",
		() => {
			const text = EncodeTrace( File(), false );
			const binary = EncodeTrace( File(), true );

			expect( new TextDecoder().decode( text ) )
				.toContain( "\"Events\":[2,0,1500.25,1.5]" );
			expect( binary[0] ).not.toBe( 0x7b );
			for ( const bytes of [text, binary] ) {
				const file = DecodeTrace( bytes );

				expect( file.Title ).toBe( "Coin Hunt" );
				expect( Array.from( file.Threads[0]!.Events ) )
					.toEqual( [2, 0, 1500.25, 1.5] );
				expect( file.Bookmarks )
					.toEqual( [{ At: 1200, Name: "Boss" }] );
			}
		},
	);

	it( "refuses what is not a trace, or one too new", () => {
		expect(
			() => DecodeTrace(
				new TextEncoder().encode( "{\"Kind\":\"other\"}" ),
			),
		).toThrow( "not a profiler trace" );
		expect(
			() => DecodeTrace(
				Encode( { ...File(), Threads: [], Format: 9 } ),
			),
		).toThrow( "newer format (9)" );
	} );
} );
