// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	AssertSamples, CollectSamples, MergeSamples, SampleCapacity,
	SampleIntervalMs,
} from "../Perf/Sampling.mjs";
import { Summarize } from "../Perf/Metrics.mjs";
import { PerfSamples } from "../Source/Engine/Diagnostics/PerfProbe";

describe( "complete perf windows from bounded worker rings", () => {
	it(
		"retains an early hitch when a window has more than one ring of frames",
		async () => {
			let now = 0;
			let reads = 0;
			const waits: number[] = [];
			const duration = SampleIntervalMs * 4.5;
			const samples = await CollectSamples( duration, async () => {
				const frames = Array<number>( 5000 ).fill( 0.2 );

				if ( reads++ === 0 ) {
					frames[0] = 40;
				}
				return { Render: { fresh: frames }, GameLogic: { logic: [1] } };
			}, async ( milliseconds ) => {
				waits.push( milliseconds );
				now += milliseconds;
			}, () => now );

			expect( waits ).toEqual( [
				SampleIntervalMs, SampleIntervalMs, SampleIntervalMs,
				SampleIntervalMs, SampleIntervalMs / 2,
			] );
			expect( samples.Render!.fresh ).toHaveLength( 25000 );
			expect( samples.Render!.fresh![0] ).toBe( 40 );
			expect( samples.GameLogic!.logic ).toEqual( [1, 1, 1, 1, 1] );
			expect( Summarize( samples.Render!, {}, {} ).maxFrame ).toBe( 40 );
		},
	);

	it(
		"merges intermittent threads and channels without retaining source "
			+ "arrays",
		() => {
			const target: Record<string, number[]> = {};
			const source = { frame: [1, 2] };
			MergeSamples( target, source );
			source.frame.fill( 99 );
			MergeSamples( target, { frame: [3], render: [0.5] } );
			MergeSamples( target, {} );
			expect( target ).toEqual( { frame: [1, 2, 3], render: [0.5] } );
		},
	);

	it(
		"rejects saturated reads instead of reporting a silently truncated "
			+ "window",
		async () => {
			const probe = new PerfSamples();
			probe.Add( "fresh", 40 );
			for ( let i = 0; i < SampleCapacity; i++ ) {
				probe.Add( "fresh", 1 );
			}
			const saturated = probe.Take();
			expect( saturated.fresh ).toHaveLength( SampleCapacity );
			expect( saturated.fresh![0] ).toBe( 1 );
			expect( () => AssertSamples( saturated ) )
				.toThrow( /ring saturated: fresh/ );
			await expect(
				CollectSamples(
					1,
					async () => ( { Render: saturated } ),
					async () => {
					},
					() => 0,
				),
			)
				.rejects.toThrow( /ring saturated/ );
		},
	);

	it(
		"uses monotonic time including the cost of reading, and skips empty "
			+ "windows",
		async () => {
			let at = 0;
			vi.spyOn( performance, "now" ).mockImplementation( () => at );
			const read = vi.fn( async () => {
				at += 100;
				return {};
			} );
			const wait = vi.fn(
				async ( milliseconds: number ) => {
					at += milliseconds;
				},
			);
			expect( await CollectSamples( SampleIntervalMs + 50, read, wait ) )
				.toEqual( {} );
			expect( read ).toHaveBeenCalledTimes( 1 );
			expect( wait ).toHaveBeenCalledWith( SampleIntervalMs );
			expect( await CollectSamples( 0, read, wait ) ).toEqual( {} );
			expect( read ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"rejects invalid durations and propagates failed worker reads",
		async () => {
			for ( const duration of [-1, NaN, Infinity] ) {
				await expect(
					CollectSamples( duration, async () => ( {} ), async () => {
					} ),
				)
					.rejects.toThrow( RangeError );
			}
			await expect(
				CollectSamples(
					1,
					async () => {
						throw new Error( "worker gone" );
					},
					async () => {
					},
				),
			)
				.rejects.toThrow( "worker gone" );
		},
	);
} );
