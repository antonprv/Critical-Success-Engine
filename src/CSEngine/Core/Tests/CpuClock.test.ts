// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import {
	AverageClock,
	ParseCounterLine,
	StartCpuClock,
} from "../Perf/CpuClock.mjs";

describe( "the CPU's clock during the perf stand", () => {
	it(
		"reads typeperf's lines: the time and the percent; not the header",
		() => {
			expect(
				ParseCounterLine(
					"\"(PDH-CSV 4.0)\",\"\\\\PC\\Processor "
						+ "Information(_Total)\\% "
					+ "Processor Performance\"",
				),
			)
				.toBeNull();
			expect(
				ParseCounterLine(
					"\"10/28/2026 05:19:08.877\",\"56.059292\"\r",
				),
			).toEqual( {
				at: new Date( 2026, 9, 28, 5, 19, 8, 877 ).getTime(),
				percent: 56.059292,
			} );
		},
	);

	it( "averages the samples of a span, none: null", () => {
		const samples = [
			{ at: 1, percent: 50 },
			{ at: 2, percent: 60 },
			{ at: 3, percent: 100 },
		];

		expect( AverageClock( samples, 1, 2 ) ).toBe( 55 );
		expect( AverageClock( samples, 5, 9 ) ).toBeNull();
	} );

	it( "samples with typeperf on Windows only, until stopped", () => {
		expect( StartCpuClock( "linux" ) ).toBeNull();
		const stdout = Object.assign(
			new EventEmitter(),
			{ setEncoding: vi.fn() },
		);
		const child = Object.assign(
			new EventEmitter(),
			{ stdout, kill: vi.fn() },
		);
		const run = vi.fn( () => child );
		const clock = StartCpuClock( "win32", run as never )!;

		expect( run )
			.toHaveBeenCalledWith(
				"typeperf",
				expect.arrayContaining( [ "-si", "1" ] ),
				expect.anything(),
			);
		// lines split anywhere between chunks
		stdout.emit(
			"data",
			"\"(PDH-CSV 4.0)\",\"x\"\r\n\"10/28/2026 "
				+ "05:19:08.000\",\"40\"\r\n\"10/28/2026 05:19:0",
		);
		stdout.emit( "data", "9.000\",\"60\"\r\n" );
		child.emit( "error", new Error( "no typeperf" ) );
		const from = new Date( 2026, 9, 28, 5, 19, 8 ).getTime();

		expect( clock.Average( from, from + 1000 ) ).toBe( 50 );
		clock.Stop();
		expect( child.kill ).toHaveBeenCalled();
	} );
} );
