// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as ConsoleManagerApi from "../Source/Engine/Diagnostics/Console/ConsoleManager";
import * as ConsoleStatsApi from "../Source/Engine/Diagnostics/Console/ConsoleStats";
import * as ConsoleTraceApi from "../Source/Engine/Diagnostics/Console/ConsoleTrace";
import * as DevConsoleApi from "../Source/Engine/Diagnostics/Console/DevConsole";
import { describe, expect, it, vi } from "vitest";
import {
	ConsoleColors, EConsoleMode, CSDevConsole, FormatBytes, FrameIntervals,
	MaxScrollback,
	type IDevConsoleHost, type FTraceCapture,
} from "../Source/Engine/Diagnostics/Console/DevConsole";
import type {
	CSDiagnosticsHub,
	FThreadStats,
} from "../Source/Engine/Diagnostics/DiagnosticsHub";
import type { FPerfSummary } from "../Source/Engine/Diagnostics/PerfProbe";
import {
	ETraceKind,
	type FThreadTrace,
} from "../Source/Engine/Diagnostics/Trace";

function Summary(
	average: number,
	max = average,
	last = average,
): FPerfSummary {
	return { Average: average, Max: max, Last: last, Count: 1 };
}

/** A hub stand-in: the threads' newest stats are set by the test. */
function FakeHub( traces: FThreadTrace[] = [] ) {
	const stats = new Map<string, FThreadStats>();

	return {
		Stats: stats,
		Threads: 3,
		SetStats: vi.fn(),
		Set: vi.fn(),
		StartTrace: vi.fn(),
		StopTrace: vi.fn( () => Promise.resolve( traces ) ),
		Memory: vi.fn( () => Promise.resolve( [
			{
				Thread: "Render",
				Gauges: {
					"Memory.JsHeapUsed": 3 * 1024 * 1024,
					"Gpu.textures": 4,
				},
			},
		] ) ),
		Thread(
			thread: string,
			summary: Record<string, FPerfSummary>,
			gauges: Record<string, number> = {},
		): void {
			stats.set( thread, { Summary: summary, Gauges: gauges, At: 0 } );
		},
	};
}

function Make(
	host: Partial<IDevConsoleHost> = {},
	traces: FThreadTrace[] = [],
) {
	const hub = FakeHub( traces );
	let now = 1_000;
	const console = new CSDevConsole( {
		Hub: hub as unknown as CSDiagnosticsHub,
		SaveTrace: () => Promise.resolve( "Saved/Profiling/x.csetrace" ),
		Clock: () => now,
		...host,
	} );
	const run = ( line: string ) => {
		const before = console.Lines.length;

		console.Submit( line );
		return console.Lines.slice( before ).map( ( l ) => l.Text );
	};

	return {
		Console: console,
		Hub: hub,
		Run: run,
		Advance: ( ms: number ) => ( now += ms ),
	};
}

/** Lets the async commands finish. */
const Settle = () => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

describe( "DevConsole", () => {
	it(
		"cycles closed -> typing -> open -> closed on the console key, as "
			+ "Unreal",
		() => {
			const { Console } = Make();
			const changed = vi.fn();
			const stop = Console.OnChange( changed );

			expect( Console.Mode ).toBe( EConsoleMode.Closed );
			Console.Toggle();
			expect( Console.Mode ).toBe( EConsoleMode.Typing );
			Console.Toggle();
			expect( Console.Mode ).toBe( EConsoleMode.Open );
			Console.Toggle();
			expect( Console.Mode ).toBe( EConsoleMode.Closed );
			expect( changed ).toHaveBeenCalledTimes( 3 );
			stop();
			Console.Toggle();
			expect( changed ).toHaveBeenCalledTimes( 3 );
		},
	);

	it(
		"closes the one-line console after a command, keeps the big one open",
		() => {
			const { Console, Run } = Make();

			Console.Toggle();
			expect( Run( "help" )[0] ).toBe( "Cmd: help" );
			expect( Console.Mode ).toBe( EConsoleMode.Closed );
			Console.Toggle();
			Console.Toggle();
			Run( "Trace.Status" );
			expect( Console.Mode ).toBe( EConsoleMode.Open );
			// Enter on an empty line closes it
			Console.Submit( "  " );
			expect( Console.Mode ).toBe( EConsoleMode.Closed );
		},
	);

	it( "keeps the history between runs and completes", () => {
		const saved: string[][] = [];
		const { Console, Run } = Make( {
			LoadHistory: () => ["stat fps"],
			SaveHistory: ( lines ) => saved.push( [...lines] ),
		} );

		expect( Console.Manager.History ).toEqual( ["stat fps"] );
		Run( "stat unit" );
		expect( saved.at( -1 ) ).toEqual( ["stat fps", "stat unit"] );
		expect( Console.Complete( "stat un" ).map( ( c ) => c.Command ) )
			.toEqual( ["stat unit", "stat unitgraph", "stat unitmax"] );
		expect( Make().Console.Manager.History ).toEqual( [] );
	} );

	it(
		"keeps at most the scrollback's lines and splits what has line breaks",
		() => {
			const { Console } = Make();

			Console.Log( "a\nb", ConsoleColors.Input );
			expect( Console.Lines.slice( -2 ) ).toEqual( [
				{ Text: "a", Color: ConsoleColors.Input },
				{ Text: "b", Color: ConsoleColors.Input },
			] );
			for ( let i = 0; i < MaxScrollback + 5; i++ ) {
				Console.Log( `${ i }` );
			}
			expect( Console.Lines ).toHaveLength( MaxScrollback );
			expect( Console.Lines.at( -1 )!.Text )
				.toBe( `${ MaxScrollback + 4 }` );
		},
	);

	it(
		"toggles stats, turns the threads' summaries on while any is shown",
		() => {
			const { Console, Hub, Run } = Make();

			Run( "stat fps" );
			Run( "stat UNIT" );
			expect( [...Console.Shown] ).toEqual( ["fps", "unit"] );
			expect( Hub.SetStats ).toHaveBeenLastCalledWith( true );
			Run( "stat fps" );
			expect( [...Console.Shown] ).toEqual( ["unit"] );
			Run( "stat detailed" );
			expect( [...Console.Shown].sort() )
				.toEqual( ["fps", "unit", "unitmax"] );
			expect( Run( "stat bogus" ) )
				.toEqual( ["Cmd: stat bogus", "Unknown stat: bogus"] );
			expect( Run( "stat" ) ).toEqual( ["Cmd: stat", "Unknown stat: "] );
			Run( "stat none" );
			expect( Console.Shown.size ).toBe( 0 );
			expect( Hub.SetStats ).toHaveBeenLastCalledWith( false );
		},
	);

	it( "draws stat fps and stat unit in Unreal's colors", () => {
		const { Console, Hub, Run } = Make();

		Hub.Thread(
			"Render",
			{
				frame: Summary( 1, 9 ),
				render: Summary( 0.5 ),
				draws: Summary( 12 ),
				triangles: Summary( 3000 ),
			},
			{ "Memory.JsHeapUsed": 2048 },
		);
		Hub.Thread(
			"GameLogic",
			{ logic: Summary( 3 ) },
			{ "Memory.JsHeapUsed": 2048 },
		);
		Run( "stat fps" );
		Run( "stat unit" );
		const [fps, unit] = Console.Panels();

		expect( fps!.Rows.map( ( row ) => row.Cells[0] ) ).toEqual( [
			{ Text: "1000.00 FPS", Color: ConsoleColors.StatGreen },
			{ Text: "1.00 ms", Color: ConsoleColors.StatGreen },
		] );
		expect(
			unit!.Rows.map(
				( row ) => (
					[
						row.Title,
						row.Cells.map( ( cell ) => cell.Text ).join( " " ),
					]
				),
			),
		).toEqual( [
			["Frame", "1.00 ms"], ["Game", "3.00 ms"], ["Draw", "0.50 ms"],
			["Physics", "-"],
			["Draws", "12"], ["Prims", "3000"], ["Mem", "4.00 KB"],
		] );
		expect( unit!.Rows[1]!.Cells[0]!.Color )
			.toBe( ConsoleColors.StatOrange );
		expect( unit!.Rows[0]!.TitleColor ).toBe( ConsoleColors.White );
		expect( unit!.Graph ).toBeUndefined();
		Run( "t.UnacceptableFrameTimeThreshold 2" );
		expect( Console.Panels()[1]!.Rows[1]!.Cells[0]!.Color )
			.toBe( ConsoleColors.StatRed );
	} );

	it( "adds the max column, raw values and the graph", () => {
		const { Console, Hub, Run } = Make();

		Hub.Thread( "Render", { frame: Summary( 2, 8, 4 ) } );
		Run( "stat unitmax" );
		Run( "stat raw" );
		Run( "stat unitgraph" );
		const unit = Console.Panels()[0]!;

		expect( unit.Rows[0]!.Cells.map( ( cell ) => cell.Text ) )
			.toEqual( ["Avg", "Max"] );
		expect( unit.Rows[1]!.Cells.map( ( cell ) => cell.Text ) )
			.toEqual( ["4.00 ms", "8.00 ms"] );
		expect( unit.Rows[1]!.TitleColor ).toBe( ConsoleColors.GraphFrame );
		expect( unit.Rows.find( ( row ) => row.Title === "Mem" ) )
			.toBeUndefined();
		expect( unit.Graph!.map( ( line ) => [line.Name, line.Values] ) )
			.toEqual( [
				["Frame", [4]], ["Game", []], ["Draw", []], ["Physics", []],
			] );
		for ( let i = 0; i < 130; i++ ) {
			Console.Panels();
		}
		expect( Console.Panels()[0]!.Graph![0]!.Values ).toHaveLength( 120 );
	} );

	it( "shows a thread's channels, memory and the hitches", () => {
		const { Console, Hub, Run } = Make();

		Hub.Thread(
			"GameLogic",
			{ logic: Summary( 1, 2 ), crossings: Summary( 4 ) },
		);
		Hub.Thread(
			"Physics",
			{ physics: Summary( 1 ) },
			{ "Memory.JsHeapUsed": 1024, Bodies: 7 },
		);
		Hub.Thread(
			"Render",
			{ frame: Summary( 1, 40 ), draws: Summary( 3 ) },
		);
		for ( const stat of ["game", "physics", "gpu", "memory", "hitches"] ) {
			Run( `stat ${ stat }` );
		}
		const panels = Object.fromEntries(
			Console.Panels().map( ( panel ) => [panel.Name, panel] ),
		);

		expect(
			panels["game"]!.Rows.slice( 1 )
				.map(
					( row ) => (
						[row.Title, row.Cells.map( ( cell ) => cell.Text )]
					),
				),
		).toEqual( [
			["logic", ["1.00 ms", "2.00 ms"]], ["crossings", ["4", "4"]],
		] );
		expect( panels["gpu"]!.Rows[2]!.Cells[0] )
			.toEqual( { Text: "3", Color: ConsoleColors.StatGreen } );
		expect(
			panels["memory"]!.Rows.map(
				( row ) => [row.Title, row.Cells[0]!.Text],
			),
		).toEqual( [
			["Physics Memory.JsHeapUsed", "1.00 KB"], ["Physics Bodies", "7"],
		] );
		expect( panels["hitches"]!.Rows.map( ( row ) => row.Cells[0] ) )
			.toEqual( [
				{ Text: "40.0 ms", Color: ConsoleColors.StatRed },
			] );
		for ( let i = 0; i < 30; i++ ) {
			Console.Panels();
		}
		expect(
			Console.Panels()
				.find( ( panel ) => panel.Name === "hitches" )!.Rows,
		).toHaveLength( 20 );
		Hub.Stats.clear();
		expect(
			Console.Panels().find( ( panel ) => panel.Name === "game" )!.Rows,
		).toHaveLength( 1 );
	} );

	it( "records a trace and saves it, with bookmarks", async () => {
		const save = vi.fn(
			( capture: FTraceCapture, name: string ) => Promise.resolve(
				`Saved/${ name }`,
			),
		);
		const started = vi.fn();
		const trace: FThreadTrace = {
			Thread: "Render",
			Names: [],
			Events: new Float64Array(),
			Truncated: false,
		};
		const { Console, Hub, Run, Advance } = Make(
			{ SaveTrace: save, OnTraceStart: started },
			[trace],
		);

		expect( Run( "Trace.Stop" ) )
			.toEqual( ["Cmd: Trace.Stop", "Trace is not recording."] );
		expect( Run( "Trace.Bookmark x" ).at( -1 ) )
			.toBe( "Trace is not recording." );
		expect( Run( "Trace.Status" ).at( -1 ) )
			.toBe( "Trace is not recording." );
		expect( Run( "Trace.Start" ).at( -1 ) )
			.toBe( "Trace started (3 threads)." );
		expect( Console.Recording ).toBe( true );
		expect( Hub.StartTrace ).toHaveBeenCalled();
		expect( started ).toHaveBeenCalled();
		expect( Run( "stat startfile" ).at( -1 ) )
			.toBe( "Trace is already recording." );
		Advance( 1500 );
		expect( Run( "Trace.Status" ).at( -1 ) )
			.toBe( "Trace recording for 1.5 s." );
		Run( "Trace.Bookmark Boss fight" );
		Run( "Trace.Bookmark" );
		expect( Run( "StopFPSChart" ).at( -1 ) )
			.toBe( "FPS chart is not recording." );
		Advance( 500 );
		Run( "stat stopfile" );
		await Settle();
		expect( Console.Recording ).toBe( false );
		expect( save ).toHaveBeenCalledWith( {
			Started: 1000, Ended: 3000, Threads: [trace],
			Bookmarks: [
				{ At: 2500, Name: "Boss fight" },
				{ At: 2500, Name: "Bookmark" },
			],
		}, "Trace-1970-01-01T00-00-01-000Z" );
		expect( Console.Lines.at( -1 )!.Text )
			.toBe(
				"Trace stopped: 1 threads, 2.0 s. Saved to "
					+ "Saved/Trace-1970-01-01T00-00-01-000Z",
			);
	} );

	it( "says when a trace could not be saved", async () => {
		const { Console, Run } = Make(
			{ SaveTrace: () => Promise.reject( new Error( "disk full" ) ) },
		);

		Run( "stat startfile" );
		Run( "Trace.Stop" );
		await Settle();
		expect( Console.Lines.at( -1 )!.Text )
			.toBe( "Trace stopped, but could not be saved: disk full" );
	} );

	it( "prints an FPS chart from the frames recorded", async () => {
		const events = new Float64Array( [
			ETraceKind.Frame, 0, 0, 1,
			ETraceKind.Frame, 0, 0, 1,
			ETraceKind.Span, 1, 0, 5,
			ETraceKind.Frame, 0, 1, 40,
		] );
		const { Console, Run } = Make( {}, [
			{
				Thread: "GameLogic",
				Names: [],
				Events: new Float64Array(),
				Truncated: false,
			},
			{
				Thread: "Render",
				Names: ["Frame", "render"],
				Events: events,
				Truncated: false,
			},
		] );

		expect( Run( "StartFPSChart" ).at( -1 ) ).toBe( "Started FPS chart." );
		expect( Run( "Trace.Stop" ).at( -1 ) )
			.toBe( "Trace is not recording." );
		Run( "StopFPSChart" );
		await Settle();
		const text = Console.Lines.map( ( line ) => line.Text );

		expect( text ).toContain( "--- Begin : FPS chart dump" );
		expect( text ).toContain( "Time: 0.04 s  Frames: 3" );
		expect( text ).toContain( "Bucket: 0 - 30  Count: 1  Time: 95.24 %" );
		expect( text )
			.toContain( "Bucket: 1000 - inf  Count: 2  Time: 4.76 %" );
		expect( text ).toContain( "Total hitch count:  1" );
		expect( text.at( -1 ) ).toBe( "--- End" );
	} );

	it(
		"reports memory, collects garbage where it can, passes frame limits on",
		async () => {
			const collect = vi.fn( () => Promise.resolve( true ) );
			const { Console, Hub, Run } = Make( { CollectGarbage: collect } );

			Run( "memreport" );
			await Settle();
			expect( Console.Lines.slice( -5 ).map( ( line ) => line.Text ) )
				.toEqual( [
					"MemReport: begin", "[Render]",
					"  Memory.JsHeapUsed: 3.00 MB",
					"  Gpu.textures: 4", "MemReport: end",
				] );
			Run( "obj gc" );
			await Settle();
			expect( Console.Lines.at( -1 )!.Text )
				.toBe( "Collecting garbage: done." );
			expect( Run( "obj list" ).at( -1 ) ).toBe( "Usage: obj gc" );
			expect( Run( "obj" ).at( -1 ) ).toBe( "Usage: obj gc" );
			Run( "t.MaxFPS 144" );
			Run( "r.VSync 0" );
			Run( "r.GpuTime 1" );
			expect( Hub.Set.mock.calls )
				.toEqual(
					[["t.MaxFPS", "144"], ["r.VSync", "0"], ["r.GpuTime", "1"]],
				);
			const bare = Make();

			bare.Run( "gc.CollectGarbage" );
			await Settle();
			expect( bare.Console.Lines.at( -1 )!.Text )
				.toBe(
					"Collecting garbage: this browser does not let a page ask "
						+ "for "
					+ "it.",
				);
		},
	);

	it( "uses the wall clock by default", () => {
		const console = new CSDevConsole( {
			Hub: FakeHub() as unknown as CSDiagnosticsHub,
			SaveTrace: () => Promise.resolve( "" ),
		} );
		const before = Date.now();

		console.Submit( "Trace.Start" );
		expect( console.Recording ).toBe( true );
		const hub = FakeHub();

		hub.Thread( "Render", { frame: Summary( 1, 99 ) } );
		const other = new CSDevConsole(
			{
				Hub: hub as unknown as CSDiagnosticsHub,
				SaveTrace: () => Promise.resolve( "" ),
			},
		);

		other.Submit( "stat hitches" );
		other.Panels();
		expect( before ).toBeLessThanOrEqual( Date.now() );
	} );
} );

describe( "the console's helpers", () => {
	it( "writes bytes in a readable unit", () => {
		expect( FormatBytes( 512 ) ).toBe( "512 B" );
		expect( FormatBytes( 1536 ) ).toBe( "1.50 KB" );
		expect( FormatBytes( 5 * 1024 ** 4 ) ).toBe( "5120.00 GB" );
	} );

	it( "takes the frames of the render thread, else the first", () => {
		const one: FThreadTrace = {
			Thread: "Main",
			Names: ["Frame"],
			Events: Float64Array.of( ETraceKind.Frame, 0, 0, 7 ),
			Truncated: false,
		};

		expect( FrameIntervals( [one] ) ).toEqual( [7] );
		expect( FrameIntervals( [] ) ).toEqual( [] );
	} );
} );

it( "keeps legacy console exports on the same constructors", () => {
	expect( ConsoleManagerApi.ConsoleManager )
		.toBe( ConsoleManagerApi.CSConsoleManager );
	expect( ConsoleStatsApi.ConsoleStats )
		.toBe( ConsoleStatsApi.CSConsoleStats );
	expect( ConsoleTraceApi.ConsoleTrace )
		.toBe( ConsoleTraceApi.CSConsoleTrace );
	expect( DevConsoleApi.DevConsole )
		.toBe( DevConsoleApi.CSDevConsole );
} );
