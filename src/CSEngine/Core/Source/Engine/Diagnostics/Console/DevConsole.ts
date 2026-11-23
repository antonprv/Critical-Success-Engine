// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ConsoleColors, ConsoleStats, FormatBytes, Stats, type StatPanel,
} from "./ConsoleStats";
import { ConsoleTrace, type ConsoleTraceHost } from "./ConsoleTrace";
import {
	ConsoleManager, type ConsoleCompletion, type ConsoleOutput,
} from "./ConsoleManager";

export {
	ConsoleColors, FormatBytes, type StatPanel, type StatRow,
} from "./ConsoleStats";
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

/** The log keeps this many lines (BaseInput.ini's MaxScrollbackSize). */
export const MaxScrollback = 1024;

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

	private readonly _stats: ConsoleStats;

	private readonly _listeners = new Set<() => void>();

	private readonly _recording: ConsoleTrace;

	private readonly _output: ConsoleOutput = {
		Log: ( line ) => this.Log( line ),
	};

	public constructor( private readonly _host: DevConsoleHost ) {
		this._stats = new ConsoleStats( _host, this.Manager );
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

	public get Shown(): ReadonlySet<string> {
		return this._stats.Shown;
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

	public Panels(): StatPanel[] {
		return this._stats.Panels();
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

	private Stat( args: string[], output: ConsoleOutput ): void {
		const name = ( args[0] ?? "" ).toLowerCase();

		if ( name === "startfile" ) {
			this._recording.Start( output, "trace" );
		} else if ( name === "stopfile" ) {
			void this._recording.Stop( output );
		} else if ( this._stats.Toggle( name ) ) {
			this.Changed();
		} else {
			output.Log( `Unknown stat: ${ args[0] ?? "" }` );
		}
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
