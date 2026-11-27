// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import type { FCseTraceFile } from "../Source/Engine/Diagnostics/CseTrace";
import {
	Analyze, Causes, ClipMs, CpuCallees, CpuCallers, CpuFrame, CpuSubtree,
	FindLeaks, IdleGaps, IsGauge, Nest, ScriptStem,
	TimerRelations, TimersInRange,
	type FCounterSeries,
} from "../Source/Engine/Diagnostics/TraceAnalysis";
import {
	ETraceKind,
	TraceStride,
	type FThreadTrace,
} from "../Source/Engine/Diagnostics/Trace";

/** A thread's trace from [kind, name, start (ms after 1000), value] rows. */
function Thread(
	thread: string,
	rows: [ETraceKind, string, number, number][],
	truncated = false,
): FThreadTrace {
	const names: string[] = [];
	const events = new Float64Array( rows.length * TraceStride );

	rows.forEach( ( [kind, name, start, value], i ) => {
		if ( !names.includes( name ) ) {
			names.push( name );
		}
		events.set(
			[kind, names.indexOf( name ), 1000 + start, value],
			i * TraceStride,
		);
	} );
	return {
		Thread: thread,
		Names: names,
		Events: events,
		Truncated: truncated,
	};
}

function File(
	threads: FThreadTrace[],
	host: FCseTraceFile["Host"] = null,
): FCseTraceFile {
	return {
		Format: 1,
		Kind: "csetrace",
		Title: "Coin Hunt",
		Started: 1000,
		Ended: 3000,
		Threads: threads,
		Bookmarks: [{ At: 1500, Name: "Boss" }],
		Host: host,
	};
}

describe( "TraceAnalysis", () => {
	it( "uses a confirmed clock to select sampled CPU in a frame", () => {
		const frame = { Index: 0, Start: 2, Ms: 2 };
		const host: NonNullable<FCseTraceFile["Host"]> = {
			Gc: [],
			Collected: [],
			Clock: { TraceUs: 1000, EpochMs: 1000 },
			Cpu: [{ Thread: "Render", Profile: {
				startTime: 1000, endTime: 6000,
				nodes: [
					{
						id: 1,
						callFrame: {
							functionName: "Draw",
							url: "x.js",
							lineNumber: 0,
							columnNumber: 0,
						},
					},
				], samples: [1, 1, 1], timeDeltas: [0, 2000, 2000],
			} }],
		};
		const report = Analyze( File( [], host ) );

		expect( CpuFrame( report, frame )?.[0]?.SelfMs ).toBe( 2 );
		expect( CpuFrame( Analyze( File( [] ) ), frame ) ).toBeNull();
		expect(
			CpuFrame(
				Analyze(
					File( [], { Gc: [], Collected: [], Clock: host.Clock! } ),
				),
				frame,
			),
		).toBeNull();
	} );
	it( "nests spans by containment", () => {
		expect( Nest( [
			{ Name: "inner", Start: 1, Ms: 2 },
			{ Name: "outer", Start: 0, Ms: 10 },
			{ Name: "deep", Start: 1.5, Ms: 0.5 },
			{ Name: "tied", Start: 10, Ms: 0.5 },
			{ Name: "next", Start: 10, Ms: 1 },
		] ).map( ( span ) => [span.Name, span.Depth] ) )
			.toEqual(
				[
					["outer", 0],
					["inner", 1],
					["deep", 2],
					["next", 0],
					["tied", 1],
				],
			);
	} );

	it( "finds a thread's gaps much longer than its usual ones", () => {
		const spans = Nest(
			[0, 2, 4, 6, 20].map(
				( start ) => ( { Name: "tick", Start: start, Ms: 1 } ),
			),
		);

		expect( IdleGaps( "GameLogic", spans ) )
			.toEqual(
				[{ Thread: "GameLogic", Start: 7, Ms: 13, Reason: "Idle gap" }],
			);
		expect( IdleGaps( "Ui", Nest( [{ Name: "one", Start: 0, Ms: 1 }] ) ) )
			.toEqual( [] );
	} );

	it(
		"calls a gauge a leak only when its floor rose in every quarter",
		() => {
			const series = (
				Name: string,
				Values: number[],
			): FCounterSeries => ( {
				Thread: "Render",
				Name,
				Times: Values.map( ( _, i ) => i * 500 ),
				Values,
			} );

			expect(
				IsGauge( "Memory.JsHeapUsed" )
				&& IsGauge( "Gpu.textures" )
				&& !IsGauge( "draws" ),
			).toBe( true );
			expect( FindLeaks( [
				series( "Gpu.textures", [1, 2, 2, 3, 3, 4, 4, 5] ),
				// a heap that breathes: its floor stays
				series(
					"Memory.JsHeapUsed",
					[100, 150, 100, 160, 100, 170, 100, 180],
				),
				// grows, but by under 5 %
				series(
					"Memory.Wasm",
					[100, 100, 101, 101, 102, 102, 103, 103],
				),
				series( "draws", [1, 2, 3, 4, 5, 6, 7, 8] ),
				series( "Gpu.programs", [1, 2, 3] ),
			] ) )
				.toEqual(
					[
						{
							Thread: "Render",
							Name: "Gpu.textures",
							From: 1,
							To: 4,
							PerSecond: 3 / 3.5,
						},
					],
				);
			expect(
				FindLeaks(
					[
						series(
							"Memory.Heap",
							[100, 100, 120, 120, 140, 140, 160, 160],
						),
					],
				)[0]!.To,
			).toBe( 160 );
			expect(
				FindLeaks(
					[
						{
							Thread: "x",
							Name: "Gpu.a",
							Times: Array( 8 ).fill( 0 ),
							Values: [1, 1, 2, 2, 3, 3, 4, 4],
						},
					],
				)[0]!.PerSecond,
			).toBe( 3000 );
		},
	);

	it(
		"reads a recording: tracks, frames, timers, counters, collections, "
			+ "drops and their causes",
		() => {
			const frames: [ETraceKind, string, number, number][] = Array.from(
				{ length: 200 },
				( _, i ) => (
					[
						ETraceKind.Frame,
						"Frame",
						i * 2,
						i === 50 ? 30 : i === 120 ? 12 : 2,
					]
				),
			);
			const report = Analyze( File(
				[
					Thread( "GameLogic", [
						[ETraceKind.Span, "logic", 0, 1],
						[ETraceKind.Span, "csharp", 0.2, 0.5],
						[ETraceKind.Span, "logic", 2, 3],
						[ETraceKind.Mark, "Loaded", 0, 0],
						[ETraceKind.Counter, "Memory.JsHeapUsed", 0, 10],
						[ETraceKind.Wait, "Physics", 100, 20],
					] ),
					Thread(
						"Render",
						[
							...frames,
							[ETraceKind.Span, "render", 100, 25],
							[ETraceKind.Wait, "Gpu", 1, 0.5],
						],
						true,
					),
					Thread( "Ui", [[ETraceKind.Frame, "Frame", 0, 5]] ),
				],
				{
					Gc: [
						{
							Thread: "Render",
							Start: 1105,
							Ms: 2,
							Kind: "Major",
							HeapBefore: 9,
							HeapAfter: 4,
						},
					],
					Collected: [
						{ Thread: "Render", Site: "Tick", Bytes: 1, Count: 1 },
					],
				},
			) );

			expect( [report.Title, report.Origin, report.DurationMs] )
				.toEqual( ["Coin Hunt", 1000, 2000] );
			expect(
				report.Threads.map(
					( thread ) => (
						[
							thread.Thread,
							thread.Rows,
							thread.Spans.length,
							thread.Waits.length,
						]
					),
				),
			).toEqual( [
				["GameLogic", 2, 3, 1], ["Render", 1, 1, 1], ["Ui", 0, 0, 0],
			] );
			// the drawing thread's frames, not the UI's
			expect( report.Frames ).toHaveLength( 200 );
			expect( report.Summary.Frames ).toBe( 200 );
			expect( report.Timers[0] )
				.toEqual(
					{
						Thread: "Render",
						Name: "render",
						Count: 1,
						TotalMs: 25,
						AverageMs: 25,
						MinMs: 25,
						MaxMs: 25,
					},
				);
			expect( report.Timers.find( ( row ) => row.Name === "logic" ) )
				.toMatchObject(
					{ Count: 2, TotalMs: 4, AverageMs: 2, MinMs: 1, MaxMs: 3 },
				);
			expect( report.Counters )
				.toEqual(
					[
						{
							Thread: "GameLogic",
							Name: "Memory.JsHeapUsed",
							Times: [0],
							Values: [10],
						},
					],
				);
			expect( report.Gc[0]!.Start ).toBe( 105 );
			expect( report.Collected ).toHaveLength( 1 );
			expect( report.Bookmarks ).toEqual( [{ At: 500, Name: "Boss" }] );
			expect( report.Truncated ).toEqual( ["Render"] );
			expect( report.Stalls.map( ( stall ) => stall.Reason ) )
				.toEqual( ["Gpu", "Physics"] );
			// 200 frames: the worst two are the 1 %, the worst one the 0.1 %
			expect(
				report.Drops.map( ( drop ) => [drop.Frame.Index, drop.Level] ),
			)
				.toEqual( [[50, "0.1%"], [120, "1%"]] );
			expect( report.Drops[0]!.Causes ).toEqual( [
				"GC Major 2.00 ms on Render", "Render: render 25.00 ms",
				"GameLogic: Physics 20.00 ms",
			] );
			expect( report.Drops[1]!.Causes ).toEqual( [] );
		},
	);

	it(
		"is empty for a recording without frames, and takes any thread's "
			+ "frames without a render thread",
		() => {
			const empty = Analyze( File( [] ) );

			expect(
				[
					empty.Frames.length,
					empty.Drops.length,
					empty.Gc.length,
					empty.Collected.length,
				],
			).toEqual( [0, 0, 0, 0] );
			expect(
				Analyze(
					File(
						[
							Thread(
								"Main",
								[[ETraceKind.Frame, "Frame", 0, 4]],
							),
							Thread( "Ui", [[ETraceKind.Frame, "Frame", 0, 9]] ),
						],
					),
				).Frames[0]!.Ms,
			).toBe( 4 );
		},
	);

	it(
		"names what DevTools saw by a thread's script after the thread (a "
			+ "hardened build's scripts are hashes)",
		() => {
			expect( ScriptStem( "http://127.0.0.1/assets/JFicJEzc.js?v=1" ) )
				.toBe( "JFicJEzc" );
			expect( ScriptStem( "http://x/assets/RenderWorker-1a2b3c4d.js" ) )
				.toBe( "RenderWorker" );
			expect( ScriptStem( "http://x/assets/RenderWorker-C2BJa-Y2.js" ) )
				.toBe( "RenderWorker" );
			const render = {
				...Thread( "Render", [] ),
				Script: "http://x/assets/JFicJEzc.js",
			};
			const report = Analyze( File( [render, Thread( "Main", [] )], {
				Gc: [
					{
						Thread: "JFicJEzc",
						Start: 1001,
						Ms: 1,
						Kind: "Minor",
						HeapBefore: 0,
						HeapAfter: 0,
					},
					{
						Thread: "Pool",
						Start: 1002,
						Ms: 1,
						Kind: "Minor",
						HeapBefore: 0,
						HeapAfter: 0,
					},
				],
				Collected: [
					{ Thread: "JFicJEzc", Site: "Tick", Bytes: 1, Count: 1 },
				],
			} ) );

			expect( report.Gc.map( ( gc ) => gc.Thread ) )
				.toEqual( ["Render", "Pool"] );
			expect( report.Collected[0]!.Thread ).toBe( "Render" );
		},
	);

	it( "lists every error with its stack, in time order", () => {
		const report = Analyze( File( [
			Thread(
				"Render",
				[[ETraceKind.Error, "late\n    at b (x.js:1:2)", 9, 0]],
			),
			Thread( "GameLogic", [[ETraceKind.Error, "early", 3, 0]] ),
		] ) );

		expect( report.Errors ).toEqual( [
			{ Thread: "GameLogic", At: 3, Message: "early", Stack: [] },
			{
				Thread: "Render",
				At: 9,
				Message: "late",
				Stack: ["at b (x.js:1:2)"],
			},
		] );
	} );

	it( "lists at most the top causes, collections first", () => {
		const frame = { Index: 0, Start: 0, Ms: 10 };
		const causes = Causes( frame, {
			Gc: [
				{
					Thread: "Main",
					Start: 1,
					Ms: 1,
					Kind: "Minor",
					HeapBefore: 0,
					HeapAfter: 0,
				},
				{
					Thread: "Main",
					Start: 50,
					Ms: 1,
					Kind: "Minor",
					HeapBefore: 0,
					HeapAfter: 0,
				},
			],
			Stalls: [{ Thread: "Ui", Start: 2, Ms: 8, Reason: "Idle gap" }],
			Threads: [
				{
					Thread: "Render",
					Rows: 1,
					Waits: [],
					Spans: [
						{ Name: "a", Start: 0, Ms: 2, Depth: 0 },
						{ Name: "b", Start: 0, Ms: 9, Depth: 0 },
					],
				},
			],
		}, 2 );

		expect( causes )
			.toEqual( ["GC Minor 1.00 ms on Main", "Render: b 9.00 ms"] );
	} );

	it(
		"filters timers to a window of time and names their callers and "
			+ "callees",
		() => {
			const threads = [{
				Thread: "GameLogic",
				Rows: 2,
				Waits: [],
				Spans: [
					{ Name: "logic", Start: 0, Ms: 50, Depth: 0 },
					{ Name: "csharp", Start: 10, Ms: 20, Depth: 1 },
					{ Name: "logic", Start: 60, Ms: 30, Depth: 0 },
				],
			}];

			expect( ClipMs( 0, 50, 40, 70 ) ).toBe( 10 );
			expect(
				TimersInRange( threads, 0, 100 )
					.map( ( row ) => [row.Name, row.Count, row.TotalMs] ),
			)
				.toEqual( [["logic", 2, 80], ["csharp", 1, 20]] );
			expect( TimersInRange( threads, 55, 100 )[0] )
				.toMatchObject( { Name: "logic", Count: 1, TotalMs: 30 } );
			expect( TimerRelations( threads, "GameLogic", "csharp", 0, 100 ) )
				.toEqual( {
					Callers: [
						{
							Thread: "GameLogic",
							Name: "logic",
							Count: 1,
							TotalMs: 50,
						},
					],
					Callees: [],
				} );
			expect(
				TimerRelations( threads, "GameLogic", "logic", 0, 100 ).Callees,
			)
				.toEqual(
					[
						{
							Thread: "GameLogic",
							Name: "csharp",
							Count: 1,
							TotalMs: 20,
						},
					],
				);
			expect( TimerRelations( threads, "Render", "logic", 0, 100 ) )
				.toEqual( { Callers: [], Callees: [] } );
			expect( TimersInRange( threads, 200, 300 ) ).toEqual( [] );
		},
	);

	it(
		"walks a sampled tree: callers, children, and the subtree under a node",
		() => {
			const nodes = [
				{
					Thread: "Render",
					Id: 1,
					Parent: null,
					Depth: 0,
					Name: "Loop",
					Url: "",
					Line: 0,
					Column: 0,
					SelfMs: 1,
					TotalMs: 4,
					Samples: 1,
				},
				{
					Thread: "Render",
					Id: 2,
					Parent: 1,
					Depth: 1,
					Name: "Draw",
					Url: "x.js",
					Line: 1,
					Column: 1,
					SelfMs: 3,
					TotalMs: 3,
					Samples: 3,
				},
				{
					Thread: "Logic",
					Id: 1,
					Parent: null,
					Depth: 0,
					Name: "Tick",
					Url: "",
					Line: 0,
					Column: 0,
					SelfMs: 2,
					TotalMs: 2,
					Samples: 1,
				},
			];

			expect(
				CpuCallers( nodes, "Render", 2 ).map( ( node ) => node.Name ),
			)
				.toEqual( ["Loop"] );
			expect(
				CpuCallees( nodes, "Render", 1 ).map( ( node ) => node.Name ),
			)
				.toEqual( ["Draw"] );
			expect(
				CpuSubtree( nodes, "Render", 2 )
					.map( ( node ) => [node.Name, node.Depth] ),
			)
				.toEqual( [["Draw", 0]] );
			expect( CpuSubtree( nodes, "Render", 9 ) ).toEqual( [] );
			expect( CpuCallers( nodes, "Render", 1 ) ).toEqual( [] );
			expect( CpuCallers( nodes, "Render", 9 ) ).toEqual( [] );
			const descendant = {
				...nodes[1]!, Id: 3, Parent: 2, Depth: 2, Name: "Shade",
			};

			expect(
				CpuSubtree( [descendant, ...nodes], "Render", 1 )
					.map( ( node ) => [node.Name, node.Depth] ),
			).toEqual( [["Shade", 2], ["Loop", 0], ["Draw", 1]] );
			expect(
				CpuCallers( [{ ...descendant, Parent: 99 }], "Render", 3 ),
			).toEqual( [] );
		},
	);

	it( "aggregates timer relations and clips callees to the window", () => {
		const threads = [{
			Thread: "GameLogic", Rows: 9, Waits: [],
			Spans: [
				{ Name: "outer", Start: 0, Ms: 20, Depth: 0 },
				{ Name: "target", Start: 2, Ms: 4, Depth: 1 },
				{ Name: "short", Start: 2, Ms: 1, Depth: 2 },
				{ Name: "long", Start: 3, Ms: 2, Depth: 2 },
				{ Name: "other", Start: 30, Ms: 10, Depth: 0 },
				{ Name: "target", Start: 31, Ms: 4, Depth: 1 },
				{ Name: "short", Start: 31, Ms: 1, Depth: 2 },
				{ Name: "target", Start: 70, Ms: 2, Depth: 0 },
			],
		}];
		const relations = TimerRelations(
			threads, "GameLogic", "target", 0, 50,
		);

		expect( relations.Callers.map( ( row ) => [row.Name, row.TotalMs] ) )
			.toEqual( [["outer", 20], ["other", 10]] );
		expect( relations.Callees.map( ( row ) => [row.Name, row.Count] ) )
			.toEqual( [["short", 2], ["long", 1]] );
		expect(
			TimerRelations( threads, "GameLogic", "target", 3.5, 4.5 )
				.Callees.map( ( row ) => [row.Name, row.TotalMs] ),
		).toEqual( [["long", 1]] );
	} );
} );
