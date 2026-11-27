// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	Trace, ETraceKind, CSTraceRecorder, TraceStride,
} from "../Source/Engine/Diagnostics/Trace";
import { PerfSamples } from "../Source/Engine/Diagnostics/PerfProbe";

/** The events of a trace as [kind, name, start, value] rows. */
function Rows( events: Float64Array, names: string[] ): unknown[][] {
	const rows: unknown[][] = [];

	for ( let i = 0; i < events.length; i += TraceStride ) {
		rows.push( [
			events[i], names[events[i + 1]!], events[i + 2], events[i + 3],
		] );
	}
	return rows;
}

describe( "TraceRecorder", () => {
	afterEach( () => {
		Trace.Stop();
	} );

	it( "records nothing until started, then every kind of event", () => {
		let now = 5;
		const recorder = new CSTraceRecorder( "Render", () => now, 1000 );

		recorder.Span( "Ignored", 0, 1 );
		expect( recorder.Recording ).toBe( false );
		recorder.Start();
		expect( recorder.Recording ).toBe( true );
		recorder.Span( "Draw", 1, 3 );
		recorder.Wait( "Present", 3, 4.5 );
		recorder.Frame( 0, 5 );
		recorder.Counter( "Draws", 12 );
		now = 7;
		recorder.Mark( "Loaded" );
		recorder.Counter( "Draws", 13, 6 );
		recorder.Span( "Draw", 8, 9 );
		const trace = recorder.Stop();

		expect( trace.Thread ).toBe( "Render" );
		expect( trace.Truncated ).toBe( false );
		expect( trace.Names ).toEqual(
			["Draw", "Present", "Frame", "Draws", "Loaded"],
		);
		expect( Rows( trace.Events, trace.Names ) ).toEqual( [
			[ETraceKind.Span, "Draw", 1001, 2],
			[ETraceKind.Wait, "Present", 1003, 1.5],
			[ETraceKind.Frame, "Frame", 1000, 5],
			[ETraceKind.Counter, "Draws", 1005, 12],
			[ETraceKind.Mark, "Loaded", 1007, 0],
			[ETraceKind.Counter, "Draws", 1006, 13],
			[ETraceKind.Span, "Draw", 1008, 1],
		] );
		expect( recorder.Recording ).toBe( false );
		expect( recorder.Now() ).toBe( 7 );
	} );

	it( "spreads events over chunks and drops what is over its limit", () => {
		const recorder = new CSTraceRecorder( "Logic", () => 0, 0, 2, 5 );

		recorder.Start();
		for ( let i = 0; i < 7; i++ ) {
			recorder.Span( `S${ i % 2 }`, i, i + 1 );
		}
		const trace = recorder.Stop();

		expect( trace.Truncated ).toBe( true );
		expect( trace.Events.length ).toBe( 5 * TraceStride );
		expect( Rows( trace.Events, trace.Names ).map( ( row ) => row[2] ) )
			.toEqual( [0, 1, 2, 3, 4] );
		// a new recording starts empty
		recorder.Start();
		expect( recorder.Stop().Events.length ).toBe( 0 );
	} );

	it( "bounds waits to one recording and closes them at Stop", () => {
		let now = 10;
		const clock = vi.fn( () => now );
		const recorder = new CSTraceRecorder( "Render", clock, 0 );

		recorder.SetWaiting( "gpu", true );
		expect( clock ).not.toHaveBeenCalled();
		recorder.Start();
		recorder.SetWaiting( "gpu", false );
		recorder.SetWaiting( "gpu", true, 11 );
		// Repeated polls keep the first edge.
		recorder.SetWaiting( "gpu", true );
		recorder.SetWaiting( "gpu", false, 16 );
		recorder.SetWaiting( "gpu", false );
		now = 17;
		recorder.SetWaiting( "state", true );
		recorder.SetWaiting( "late", true, 18 );
		now = 19;
		recorder.SetWaiting( "late", false );
		now = 20;
		const trace = recorder.Stop();

		expect( Rows( trace.Events, trace.Names ) ).toEqual( [
			[ETraceKind.Wait, "gpu", 11, 5],
			[ETraceKind.Wait, "late", 18, 1],
			[ETraceKind.Wait, "state", 17, 3],
		] );
		expect( clock ).toHaveBeenCalledTimes( 3 );
		recorder.Start();
		recorder.SetWaiting( "discarded", true, 21 );
		recorder.Start();
		expect( recorder.Stop().Events ).toHaveLength( 0 );
	} );

	it( "marks truncation when a final wait exceeds the event limit", () => {
		const recorder = new CSTraceRecorder( "Render", () => 2, 0, 1, 1 );

		recorder.Start();
		recorder.Mark( "first", 0 );
		recorder.SetWaiting( "gpu", true, 1 );
		expect( recorder.Stop().Truncated ).toBe( true );
	} );

	it( "is the thread's own, named by the worker", () => {
		Trace.Thread = "Physics";
		expect( Trace.Thread ).toBe( "Physics" );
		Trace.Thread = "Main";
		expect( typeof Trace.Now() ).toBe( "number" );
	} );

	it( "takes PerfSamples' spans and samples while recording", () => {
		let now = 0;
		const samples = new PerfSamples( 4, () => now );

		Trace.Start();
		const begin = samples.Begin();

		now = 2;
		samples.End( "render", begin );
		samples.Add( "draws", 9 );
		const trace = Trace.Stop();
		const rows = Rows( trace.Events, trace.Names );

		expect( rows.map( ( row ) => [row[0], row[1], row[3]] ) ).toEqual( [
			[ETraceKind.Span, "render", 2],
			[ETraceKind.Counter, "draws", 9],
		] );
		expect( rows[0]![2] ).toBe( performance.timeOrigin );
	} );
} );

describe( "PerfSamples.Summary", () => {
	it(
		"gives each channel's average, max and last since the last call",
		() => {
			const samples = new PerfSamples( 2 );

			samples.Add( "frame", 2 );
			samples.Add( "frame", 6 );
			samples.Add( "frame", 4 );
			samples.Add( "draws", 10 );
			expect( samples.Summary() ).toEqual( {
				frame: { Average: 4, Max: 6, Last: 4, Count: 3 },
				draws: { Average: 10, Max: 10, Last: 10, Count: 1 },
			} );
			samples.Add( "draws", 3 );
			expect( samples.Summary() ).toEqual( {
				draws: { Average: 3, Max: 3, Last: 3, Count: 1 },
			} );
			// the harness's rings are not touched by it
			expect( samples.Take().frame ).toEqual( [6, 4] );
		},
	);
} );
