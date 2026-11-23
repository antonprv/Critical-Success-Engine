// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ThreadStats } from "../DiagnosticsHub";
import { ConsoleTrace, type ConsoleTraceHost } from "./ConsoleTrace";
import {
	ConsoleManager, type ConsoleCompletion, type ConsoleOutput,
} from "./ConsoleManager";

export { FrameIntervals, type TraceCapture } from "./ConsoleTrace";

/**
 * Unreal's console states: closed; one input line at the bottom; the log over
 * most of the screen.
 */
export const enum ConsoleMode {
	Closed = "closed",
	Typing = "typing",
	Open = "open",
}

/**
 * Unreal's console colors (BaseInput.ini, Console.cpp) and the stat colors that
 * survive video compression.
 */
export const ConsoleColors = {
	Input: "rgb(230,230,230)",
	History: "rgb(180,180,180)",
	Command: "rgb(144,109,185)",
	Variable: "rgb(86,158,86)",
	Faded: "rgb(100,100,100)",
	Border: "rgb(140,140,140)",
	CursorLine: "rgb(0,50,0)",
	StatGreen: "rgb(127,202,159)",
	StatOrange: "rgb(244,186,112)",
	StatRed: "rgb(233,109,99)",
	White: "rgb(255,255,255)",
	/** stat unitgraph's line of each row. */
	GraphFrame: "rgb(100,255,100)",
	GraphGame: "rgb(255,100,100)",
	GraphDraw: "rgb(100,100,255)",
	GraphPhysics: "rgb(255,160,100)",
	GraphGpu: "rgb(255,255,100)",
} as const;

/** The log keeps this many lines (BaseInput.ini's MaxScrollbackSize). */
export const MaxScrollback = 1024;

/**
 * One line of a stat overlay: a title on the left (may be empty), its values on
 * the right.
 */
export interface StatRow {
	Title: string;
	TitleColor: string;
	Cells: { Text: string; Color: string; }[];
}

/**
 * A stat overlay (stat fps, stat unit...): rows, and stat unitgraph's lines of
 * frame times.
 */
export interface StatPanel {
	Name: string;
	Rows: StatRow[];
	Graph?: { Name: string; Color: string; Values: number[]; }[];
}

export interface DevConsoleHost extends ConsoleTraceHost {
	/**
	 * obj gc: a full collection where the host can ask for one (the desktop's
	 * DevTools link).
	 */
	CollectGarbage?(): Promise<boolean>;
	/** The history between runs. */
	LoadHistory?(): string[];
	SaveHistory?( lines: readonly string[] ): void;
}

/** The stats `stat <name>` toggles, with their help (Unreal's names). */
const Stats = [
	{ Name: "fps", Help: "Display average FPS." },
	{
		Name: "unit",
		Help: "Display frame times for Game Thread, Render Thread and Physics.",
	},
	{
		Name: "unitmax",
		Help: "Same as stat unit, but with max values also displayed.",
	},
	{
		Name: "unitgraph",
		Help: "Displays a frame time stats graphed over time.",
	},
	{ Name: "raw", Help: "Display the raw (unsmoothed) unit values." },
	{ Name: "game", Help: "Display the game logic thread's work." },
	{ Name: "physics", Help: "Display the physics thread's work." },
	{ Name: "gpu", Help: "Display draw calls, triangles and the GPU." },
	{ Name: "memory", Help: "Display every thread's memory." },
	{
		Name: "hitches",
		Help: "Display a scrolling hitch time when frame hitches occur.",
	},
	{ Name: "detailed", Help: "Display detailed frame and fps timings." },
	{ Name: "none", Help: "Hide every stat." },
	{
		Name: "startfile",
		Help: "Starts a stats capture (the profiler's trace).",
	},
	{ Name: "stopfile", Help: "Finishes a stats capture and saves it." },
] as const;

/** Bytes in a readable unit. */
export function FormatBytes( bytes: number ): string {
	const units = ["B", "KB", "MB", "GB"];
	let value = bytes;
	let unit = 0;

	while ( value >= 1024 && unit < units.length - 1 ) {
		value /= 1024;
		unit++;
	}
	return `${ value.toFixed( unit === 0 ? 0 : 2 ) } ${ units[unit] }`;
}

/**
 * The developer console of a dev build (`~`), Unreal's: its states, its log,
 * its commands (stat overlays, the profiler's recording, frame limits, memory)
 * and the stat overlays they show. The page's UI draws it (the UI plugin's
 * EngineConsole document) and calls Toggle, Submit and Complete.
 */
export class DevConsole {
	public readonly Manager = new ConsoleManager();

	private _mode = ConsoleMode.Closed;

	private readonly _lines: { Text: string; Color: string; }[] = [];

	private readonly _shown = new Set<string>();

	private readonly _listeners = new Set<() => void>();

	private readonly _recording: ConsoleTrace;

	private readonly _graph = new Map<string, number[]>();

	private readonly _hitches: { At: number; Ms: number; }[] = [];

	private readonly _output: ConsoleOutput = {
		Log: ( line ) => this.Log( line ),
	};

	public constructor( private readonly _host: DevConsoleHost ) {
		this._recording = new ConsoleTrace( _host, () => this.Changed() );
		this.AddCommands();
		this.Manager.LoadHistory( _host.LoadHistory?.() ?? [] );
	}

	public get Mode(): ConsoleMode {
		return this._mode;
	}

	public get Lines(): readonly { Text: string; Color: string; }[] {
		return this._lines;
	}

	/** The stats shown now (`stat fps` -> "fps"). */
	public get Shown(): ReadonlySet<string> {
		return this._shown;
	}

	public get Recording(): boolean {
		return this._recording.Recording;
	}

	/** Called when anything it shows changed (mode, log, stats). */
	public OnChange( listener: () => void ): () => void {
		this._listeners.add( listener );
		return () => this._listeners.delete( listener );
	}

	/**
	 * The console key (`~`): closed -> the input line -> the big console ->
	 * closed.
	 */
	public Toggle(): void {
		this.SetMode( this._mode === ConsoleMode.Closed
			? ConsoleMode.Typing
			: this._mode === ConsoleMode.Typing
				? ConsoleMode.Open
				: ConsoleMode.Closed );
	}

	public Close(): void {
		this.SetMode( ConsoleMode.Closed );
	}

	/**
	 * Enter: runs the line; the one-line console closes after it, as Unreal's
	 * does.
	 */
	public Submit( line: string ): void {
		if ( line.trim() === "" ) {
			this.Close();
			return;
		}
		this.Manager.Execute( line, this._output );
		this._host.SaveHistory?.( this.Manager.History );
		if ( this._mode === ConsoleMode.Typing ) {
			this.Close();
		}
		this.Changed();
	}

	public Complete( input: string ): ConsoleCompletion[] {
		return this.Manager.Complete( input );
	}

	public Log( text: string, color: string = ConsoleColors.History ): void {
		for ( const line of text.split( "\n" ) ) {
			this._lines.push( { Text: line, Color: color } );
		}
		if ( this._lines.length > MaxScrollback ) {
			this._lines.splice( 0, this._lines.length - MaxScrollback );
		}
		this.Changed();
	}

	/**
	 * The overlays of the stats shown, from the threads' newest summaries;
	 * feeds the graph and hitches.
	 */
	public Panels(): StatPanel[] {
		const stats = this._host.Hub.Stats;
		const panels: StatPanel[] = [];
		const raw = this._shown.has( "raw" );
		const value = ( thread: string, channel: string ) => {
			const summary = stats.get( thread )?.Summary[channel];

			return summary ? ( raw ? summary.Last : summary.Average ) : null;
		};
		const max = ( thread: string, channel: string ) => (
			stats.get( thread )?.Summary[channel]?.Max ?? null
		);
		const frame = value( "Render", "frame" );

		this.Feed( "Frame", frame );
		this.Feed( "Game", value( "GameLogic", "logic" ) );
		this.Feed( "Draw", value( "Render", "render" ) );
		this.Feed( "Physics", value( "Physics", "physics" ) );
		this.FeedHitches( max( "Render", "frame" ) );
		if ( this._shown.has( "fps" ) && frame !== null ) {
			const color = this.FrameColor( frame );

			panels.push( {
				Name: "fps",
				Rows: [
					{
						Title: "",
						TitleColor: color,
						Cells: [
							{
								Text: `${ ( 1000 / frame ).toFixed( 2 ) } FPS`,
								Color: color,
							},
						],
					},
					{
						Title: "",
						TitleColor: color,
						Cells: [
							{
								Text: `${ frame.toFixed( 2 ) } ms`,
								Color: color,
							},
						],
					},
				],
			} );
		}
		if ( this._shown.has( "unit" )
			|| this._shown.has( "unitmax" )
			|| this._shown.has( "unitgraph" ) ) {
			panels.push( this.UnitPanel( value, max ) );
		}
		if ( this._shown.has( "game" ) ) {
			panels.push( this.ThreadPanel( "game", stats.get( "GameLogic" ) ) );
		}
		if ( this._shown.has( "physics" ) ) {
			panels.push(
				this.ThreadPanel( "physics", stats.get( "Physics" ) ),
			);
		}
		if ( this._shown.has( "gpu" ) ) {
			panels.push( this.ThreadPanel( "gpu", stats.get( "Render" ) ) );
		}
		if ( this._shown.has( "memory" ) ) {
			panels.push( this.MemoryPanel( stats ) );
		}
		if ( this._shown.has( "hitches" ) ) {
			panels.push( {
				Name: "hitches",
				Rows: this._hitches.map( ( hitch ) => ( {
					Title: "",
					TitleColor: ConsoleColors.White,
					Cells: [
						{
							Text: `${ hitch.Ms.toFixed( 1 ) } ms`,
							Color: this.FrameColor( hitch.Ms ),
						},
					],
				} ) ),
			} );
		}
		return panels;
	}

	private SetMode( mode: ConsoleMode ): void {
		this._mode = mode;
		this.Changed();
	}

	private Changed(): void {
		for ( const listener of [...this._listeners] ) {
			listener();
		}
	}

	private Number( name: string ): number {
		return Number( this.Manager.Variable( name )!.Value );
	}

	/**
	 * Unreal's GetFrameTimeDisplayColor: green within the target, orange over
	 * it, red over the unacceptable.
	 */
	private FrameColor( ms: number ): string {
		return ms > this.Number( "t.UnacceptableFrameTimeThreshold" )
			? ConsoleColors.StatRed
			: ms > this.Number( "t.TargetFrameTimeThreshold" )
				? ConsoleColors.StatOrange
				: ConsoleColors.StatGreen;
	}

	private Feed( name: string, value: number | null ): void {
		if ( value === null ) {
			return;
		}
		const series = this._graph.get( name ) ?? [];

		series.push( value );
		if ( series.length > 120 ) {
			series.shift();
		}
		this._graph.set( name, series );
	}

	private FeedHitches( longest: number | null ): void {
		if ( longest === null
			|| longest <= this.Number( "t.HitchFrameTimeThreshold" ) ) {
			return;
		}
		this._hitches.unshift(
			{ At: this._host.Clock?.() ?? Date.now(), Ms: longest },
		);
		this._hitches.length = Math.min( this._hitches.length, 20 );
	}

	private UnitPanel(
		value: ( thread: string, channel: string ) => number | null,
		max: ( thread: string, channel: string ) => number | null,
	): StatPanel {
		const withMax = this._shown.has( "unitmax" );
		const graph = this._shown.has( "unitgraph" );
		const rows: StatRow[] = [];
		const cell = (
			ms: number | null,
			format: ( v: number ) => string,
		) => ( ms === null
			? { Text: "-", Color: ConsoleColors.Faded }
			: { Text: format( ms ), Color: this.FrameColor( ms ) } );
		const time = (
			title: string,
			graphColor: string,
			thread: string,
			channel: string,
		) => {
			rows.push( {
				Title: title,
				TitleColor: graph ? graphColor : ConsoleColors.White,
				Cells: [
					cell(
						value( thread, channel ),
						( v ) => `${ v.toFixed( 2 ) } ms`,
					),
					...withMax
						? [
							cell(
								max( thread, channel ),
								( v ) => `${ v.toFixed( 2 ) } ms`,
							),
						]
						: [],
				],
			} );
		};

		if ( withMax ) {
			rows.push( {
				Title: "",
				TitleColor: ConsoleColors.White,
				Cells: [
					{ Text: "Avg", Color: ConsoleColors.White },
					{ Text: "Max", Color: ConsoleColors.White },
				],
			} );
		}
		time( "Frame", ConsoleColors.GraphFrame, "Render", "frame" );
		time( "Game", ConsoleColors.GraphGame, "GameLogic", "logic" );
		time( "Draw", ConsoleColors.GraphDraw, "Render", "render" );
		time( "Physics", ConsoleColors.GraphPhysics, "Physics", "physics" );
		const render = this._host.Hub.Stats.get( "Render" )?.Summary;
		const count = ( title: string, channel: string ) => {
			const summary = render?.[channel];

			if ( summary ) {
				rows.push( {
					Title: title,
					TitleColor: ConsoleColors.White,
					Cells: [
						{
							Text: `${ Math.round( summary.Last ) }`,
							Color: ConsoleColors.StatGreen,
						},
					],
				} );
			}
		};

		count( "Draws", "draws" );
		count( "Prims", "triangles" );
		let heap = 0;

		for ( const thread of this._host.Hub.Stats.values() ) {
			heap += thread.Gauges["Memory.JsHeapUsed"] ?? 0;
		}
		if ( heap > 0 ) {
			rows.push( {
				Title: "Mem",
				TitleColor: ConsoleColors.White,
				Cells: [
					{
						Text: FormatBytes( heap ),
						Color: ConsoleColors.StatGreen,
					},
				],
			} );
		}
		return {
			Name: "unit",
			Rows: rows,
			...graph
				? {
					Graph: [
						{ Name: "Frame", Color: ConsoleColors.GraphFrame },
						{ Name: "Game", Color: ConsoleColors.GraphGame },
						{ Name: "Draw", Color: ConsoleColors.GraphDraw },
						{ Name: "Physics", Color: ConsoleColors.GraphPhysics },
					].map(
						( line ) => ( {
							...line,
							Values: [...this._graph.get( line.Name ) ?? []],
						} ),
					),
				}
				: {},
		};
	}

	/** A thread's channels: times as ms (avg, max), counts as numbers. */
	private ThreadPanel(
		name: string,
		stats: ThreadStats | undefined,
	): StatPanel {
		const rows: StatRow[] = [{
			Title: "",
			TitleColor: ConsoleColors.White,
			Cells: [
				{ Text: "Avg", Color: ConsoleColors.White },
				{ Text: "Max", Color: ConsoleColors.White },
			],
		}];
		const counts = new Set(
			["draws", "triangles", "bodies", "crossings", "crossingBytes"],
		);

		for ( const [channel, summary] of Object.entries(
			stats?.Summary ?? {},
		) ) {
			const format = ( v: number ) => ( counts.has( channel )
				? `${ Math.round( v ) }`
				: `${ v.toFixed( 2 ) } ms` );
			const color = ( v: number ) => ( counts.has( channel )
				? ConsoleColors.StatGreen
				: this.FrameColor( v ) );

			rows.push( {
				Title: channel,
				TitleColor: ConsoleColors.White,
				Cells: [
					{
						Text: format( summary.Average ),
						Color: color( summary.Average ),
					},
					{
						Text: format( summary.Max ),
						Color: color( summary.Max ),
					},
				],
			} );
		}
		return { Name: name, Rows: rows };
	}

	private MemoryPanel( stats: ReadonlyMap<string, ThreadStats> ): StatPanel {
		const rows: StatRow[] = [];

		for ( const [thread, { Gauges }] of stats ) {
			for ( const [gauge, bytes] of Object.entries( Gauges ) ) {
				rows.push( {
					Title: `${ thread } ${ gauge }`,
					TitleColor: ConsoleColors.White,
					Cells: [{
						Text: gauge.startsWith( "Memory." )
							? FormatBytes( bytes )
							: `${ bytes }`,
						Color: ConsoleColors.StatGreen,
					}],
				} );
			}
		}
		return { Name: "memory", Rows: rows };
	}

	private Stat( args: string[], output: ConsoleOutput ): void {
		const name = ( args[0] ?? "" ).toLowerCase();

		switch ( name ) {
			case "none":
				this._shown.clear();
				break;
			case "startfile":
				this._recording.Start( output, "trace" );
				return;
			case "stopfile":
				void this._recording.Stop( output );
				return;
			case "detailed":
				for ( const stat of ["fps", "unit", "unitmax"] ) {
					this._shown.add( stat );
				}
				break;
			default:
				if ( !Stats.some( ( stat ) => stat.Name === name ) ) {
					output.Log( `Unknown stat: ${ args[0] ?? "" }` );
					return;
				}
				if ( this._shown.has( name ) ) {
					this._shown.delete( name );
				}
				else {
					this._shown.add( name );
				}
		}
		this._host.Hub.SetStats( this._shown.size > 0 );
		this.Changed();
	}

	private AddCommands(): void {
		const manager = this.Manager;

		manager.AddCommand( {
			Name: "stat",
			Help: "Toggles a stat overlay: stat fps, stat unit, stat none...",
			Arguments: Stats,
			Execute: ( args, output ) => this.Stat( args, output ),
		} );
		manager.AddCommand( {
			Name: "Trace.Start",
			Help: "Starts recording a trace of every thread for the profiler.",
			Execute: ( _, output ) => this._recording.Start( output, "trace" ),
		} );
		manager.AddCommand( {
			Name: "Trace.Stop",
			Help: "Stops the trace and saves it (.csetrace) for the profiler.",
			Execute: ( _, output ) => void this._recording.Stop( output ),
		} );
		manager.AddCommand( {
			Name: "Trace.Status",
			Help: "Says whether a trace is recording.",
			Execute: ( _, output ) => this._recording.Status( output ),
		} );
		manager.AddCommand( {
			Name: "Trace.Bookmark",
			Help: "Marks this moment in the trace: Trace.Bookmark <name>.",
			Execute: ( args, output ) => this._recording.Bookmark(
				args, output,
			),
		} );
		manager.AddCommand( {
			Name: "StartFPSChart",
			Help: "Starts gathering frame times for an FPS chart.",
			Execute: ( _, output ) => this._recording.Start(
				output, "fpschart",
			),
		} );
		manager.AddCommand( {
			Name: "StopFPSChart",
			Help: "Stops the FPS chart and prints it.",
			Execute: ( _, output ) => void this._recording.Stop(
				output, "fpschart",
			),
		} );
		manager.AddCommand( {
			Name: "MemReport",
			Help:
				"Prints every thread's memory (JS heap, WASM, GPU objects, "
					+ "counts).",
			Execute: ( _, output ) => void this.MemReport( output ),
		} );
		manager.AddCommand( {
			Name: "obj",
			Help: "obj gc: collects garbage now (where the host can).",
			Arguments: [{ Name: "gc", Help: "Collect garbage." }],
			Execute: ( args, output ) => {
				if ( ( args[0] ?? "" ).toLowerCase() !== "gc" ) {
					output.Log( "Usage: obj gc" );
					return;
				}
				void this.CollectGarbage( output );
			},
		} );
		manager.AddCommand( {
			Name: "gc.CollectGarbage",
			Help: "Collects garbage now (where the host can).",
			Execute: ( _, output ) => void this.CollectGarbage( output ),
		} );
		manager.AddCommand( {
			Name: "help",
			Help: "Lists every console command and variable.",
			Execute: ( _, output ) => {
				for ( const line of manager.Describe() ) {
					output.Log( line );
				}
			},
		} );
		const send = ( value: string, name: string ) => this._host.Hub.Set(
			name,
			value,
		);

		manager.AddVariable( {
			Name: "t.MaxFPS",
			Help: "Caps the frame rate (0: no cap).",
			Value: "0",
			Changed: ( value ) => send( value, "t.MaxFPS" ),
		} );
		manager.AddVariable( {
			Name: "r.GpuTime",
			Help:
				"1: the GPU's time of each frame is measured (timestamp "
					+ "queries, WebGPU) and recorded as a \"gpu\" span while "
					+ "the profiler records.",
			Value: "0",
			Changed: ( value ) => send( value, "r.GpuTime" ),
		} );
		manager.AddVariable( {
			Name: "r.VSync",
			Help:
				"0: frames as fast as the GPU takes them; 1: at the display's "
					+ "rate.",
			Value: "1",
			Changed: ( value ) => send( value, "r.VSync" ),
		} );
		manager.AddVariable( {
			Name: "t.TargetFrameTimeThreshold",
			Help:
				"The target frame time (in ms); values below this will be "
					+ "drawn in green, values above will be yellow or red "
					+ "depending on the severity.",
			Value: ( 1000 / 600 ).toFixed( 2 ),
		} );
		manager.AddVariable( {
			Name: "t.UnacceptableFrameTimeThreshold",
			Help:
				"The frame time theshold for what is considered completely "
					+ "unacceptable (in ms); values above this will be drawn "
					+ "as red.",
			Value: ( 1000 / 144 ).toFixed( 2 ),
		} );
		manager.AddVariable( {
			Name: "t.HitchFrameTimeThreshold",
			Help: "Definition of a hitchy frame (in ms).",
			Value: ( 1000 / 60 ).toFixed( 2 ),
		} );
	}

	private async MemReport( output: ConsoleOutput ): Promise<void> {
		output.Log( "MemReport: begin" );
		for ( const { Thread, Gauges } of await this._host.Hub.Memory() ) {
			output.Log( `[${ Thread }]` );
			for ( const [name, value] of Object.entries( Gauges ) ) {
				output.Log(
					" "
						+ ` ${ name }: ${ name.startsWith( "Memory." ) ? FormatBytes( value ) : value }`,
				);
			}
		}
		output.Log( "MemReport: end" );
	}

	private async CollectGarbage( output: ConsoleOutput ): Promise<void> {
		const collected = await this._host.CollectGarbage?.() ?? false;

		output.Log(
			collected
				? "Collecting garbage: done."
				: "Collecting garbage: this browser does not let a page ask for it.",
		);
	}
}
