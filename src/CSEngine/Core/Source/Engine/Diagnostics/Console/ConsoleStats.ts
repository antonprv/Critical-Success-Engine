// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FThreadStats } from "../DiagnosticsHub";
import type { CSConsoleManager } from "./ConsoleManager";
import type { IConsoleTraceHost } from "./ConsoleTrace";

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

/**
 * One line of a stat overlay: a title on the left (may be empty), its values on
 * the right.
 */
export interface FStatRow {
	Title: string;
	TitleColor: string;
	Cells: { Text: string; Color: string; }[];
}

/**
 * A stat overlay (stat fps, stat unit...): rows, and stat unitgraph's lines of
 * frame times.
 */
export interface FStatPanel {
	Name: string;
	Rows: FStatRow[];
	Graph?: { Name: string; Color: string; Values: number[]; }[];
}

/** The stats `stat <name>` toggles, with their help (Unreal's names). */
export const Stats = [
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

export class CSConsoleStats {
	private readonly _shown = new Set<string>();

	private readonly _graph = new Map<string, number[]>();

	private readonly _hitches: { At: number; Ms: number; }[] = [];

	public constructor(
		private readonly _host: Pick<IConsoleTraceHost, "Hub" | "Clock">,
		private readonly _manager: Pick<CSConsoleManager, "Variable">,
	) {
	}

	/** The stats shown now (`stat fps` -> "fps"). */
	public get Shown(): ReadonlySet<string> {
		return this._shown;
	}

	/**
	 * The overlays of the stats shown, from the threads' newest summaries;
	 * feeds the graph and hitches.
	 */
	public Panels(): FStatPanel[] {
		const stats = this._host.Hub.Stats;
		const panels: FStatPanel[] = [];
		const raw = this._shown.has( "raw" );
		const value = ( thread: string, channel: string ) => {
			const summary = stats.get( thread )?.Summary[channel];

			return summary ? ( raw ? summary.Last : summary.Average ) : null;
		};
		const max = ( thread: string, channel: string ) => (
			stats.get( thread )?.Summary[channel]?.Max ?? null
		);
		const frame = value( "Render", "frame" );

		this.FeedInternal( "Frame", frame );
		this.FeedInternal( "Game", value( "GameLogic", "logic" ) );
		this.FeedInternal( "Draw", value( "Render", "render" ) );
		this.FeedInternal( "Physics", value( "Physics", "physics" ) );
		this.FeedHitchesInternal( max( "Render", "frame" ) );
		if ( this._shown.has( "fps" ) && frame !== null ) {
			const color = this.FrameColorInternal( frame );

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
			panels.push( this.UnitPanelInternal( value, max ) );
		}
		if ( this._shown.has( "game" ) ) {
			panels.push( this.ThreadPanelInternal( "game", stats.get( "GameLogic" ) ) );
		}
		if ( this._shown.has( "physics" ) ) {
			panels.push(
				this.ThreadPanelInternal( "physics", stats.get( "Physics" ) ),
			);
		}
		if ( this._shown.has( "gpu" ) ) {
			panels.push( this.ThreadPanelInternal( "gpu", stats.get( "Render" ) ) );
		}
		if ( this._shown.has( "memory" ) ) {
			panels.push( this.MemoryPanelInternal( stats ) );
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
							Color: this.FrameColorInternal( hitch.Ms ),
						},
					],
				} ) ),
			} );
		}
		return panels;
	}

	private NumberInternal( name: string ): number {
		return Number( this._manager.Variable( name )!.Value );
	}

	/**
	 * Unreal's GetFrameTimeDisplayColor: green within the target, orange over
	 * it, red over the unacceptable.
	 */
	private FrameColorInternal( ms: number ): string {
		return ms > this.NumberInternal( "t.UnacceptableFrameTimeThreshold" )
			? ConsoleColors.StatRed
			: ms > this.NumberInternal( "t.TargetFrameTimeThreshold" )
				? ConsoleColors.StatOrange
				: ConsoleColors.StatGreen;
	}

	private FeedInternal( name: string, value: number | null ): void {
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

	private FeedHitchesInternal( longest: number | null ): void {
		if ( longest === null
			|| longest <= this.NumberInternal( "t.HitchFrameTimeThreshold" ) ) {
			return;
		}
		this._hitches.unshift(
			{ At: this._host.Clock?.() ?? Date.now(), Ms: longest },
		);
		this._hitches.length = Math.min( this._hitches.length, 20 );
	}

	private UnitPanelInternal(
		value: ( thread: string, channel: string ) => number | null,
		max: ( thread: string, channel: string ) => number | null,
	): FStatPanel {
		const withMax = this._shown.has( "unitmax" );
		const graph = this._shown.has( "unitgraph" );
		const rows: FStatRow[] = [];
		const cell = (
			ms: number | null,
			format: ( v: number ) => string,
		) => ( ms === null
			? { Text: "-", Color: ConsoleColors.Faded }
			: { Text: format( ms ), Color: this.FrameColorInternal( ms ) } );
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
	private ThreadPanelInternal(
		name: string,
		stats: FThreadStats | undefined,
	): FStatPanel {
		const rows: FStatRow[] = [{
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
				: this.FrameColorInternal( v ) );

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

	private MemoryPanelInternal( stats: ReadonlyMap<string, FThreadStats> ): FStatPanel {
		const rows: FStatRow[] = [];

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

	public Toggle( name: string ): boolean {

		switch ( name ) {
			case "none":
				this._shown.clear();
				break;
			case "detailed":
				for ( const stat of ["fps", "unit", "unitmax"] ) {
					this._shown.add( stat );
				}
				break;
			default:
				if ( !Stats.some( ( stat ) => stat.Name === name ) ) {
					return false;
				}
				if ( this._shown.has( name ) ) {
					this._shown.delete( name );
				}
				else {
					this._shown.add( name );
				}
		}
		this._host.Hub.SetStats( this._shown.size > 0 );
		return true;
	}
}

/** @deprecated Use FStatRow. */
export type { FStatRow as StatRow };

/** @deprecated Use FStatPanel. */
export type { FStatPanel as StatPanel };

/** @deprecated Use CSConsoleStats. */
export { CSConsoleStats as ConsoleStats };
