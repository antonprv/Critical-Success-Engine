// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ConsoleColors, CSConsoleStats, type FStatPanel,
} from "./ConsoleStats";
import { RegisterConsoleCommands } from "./ConsoleCommands";
import { CSConsoleTrace, type IConsoleTraceHost } from "./ConsoleTrace";
import {
	CSConsoleManager, type FConsoleCompletion, type IConsoleOutput,
} from "./ConsoleManager";

export {
	ConsoleColors, FormatBytes, type FStatPanel, type FStatRow,
} from "./ConsoleStats";
export { FrameIntervals, type FTraceCapture } from "./ConsoleTrace";

/**
 * Unreal's console states: closed; one input line at the bottom; the log over
 * most of the screen.
 */
export const enum EConsoleMode {
	Closed = "closed",
	Typing = "typing",
	Open = "open",
}

/** The log keeps this many lines (BaseInput.ini's MaxScrollbackSize). */
export const MaxScrollback = 1024;

export interface IDevConsoleHost extends IConsoleTraceHost {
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
export class CSDevConsole {
	public readonly Manager = new CSConsoleManager();

	private _mode = EConsoleMode.Closed;

	private readonly _lines: { Text: string; Color: string; }[] = [];

	private readonly _stats: CSConsoleStats;

	private readonly _listeners = new Set<() => void>();

	private readonly _recording: CSConsoleTrace;

	private readonly _output: IConsoleOutput = {
		Log: ( line ) => this.Log( line ),
	};

	public constructor( private readonly _host: IDevConsoleHost ) {
		this._stats = new CSConsoleStats( _host, this.Manager );
		this._recording = new CSConsoleTrace( _host, () => this.ChangedInternal() );
		RegisterConsoleCommands(
			this.Manager, _host, this._recording,
			( args, output ) => this.StatInternal( args, output ),
		);
		this.Manager.LoadHistory( _host.LoadHistory?.() ?? [] );
	}

	public get Mode(): EConsoleMode {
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
		this.SetModeInternal( this._mode === EConsoleMode.Closed
			? EConsoleMode.Typing
			: this._mode === EConsoleMode.Typing
				? EConsoleMode.Open
				: EConsoleMode.Closed );
	}

	public Close(): void {
		this.SetModeInternal( EConsoleMode.Closed );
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
		if ( this._mode === EConsoleMode.Typing ) {
			this.Close();
		}
		this.ChangedInternal();
	}

	public Complete( input: string ): FConsoleCompletion[] {
		return this.Manager.Complete( input );
	}

	public Log( text: string, color: string = ConsoleColors.History ): void {
		for ( const line of text.split( "\n" ) ) {
			this._lines.push( { Text: line, Color: color } );
		}
		if ( this._lines.length > MaxScrollback ) {
			this._lines.splice( 0, this._lines.length - MaxScrollback );
		}
		this.ChangedInternal();
	}

	public Panels(): FStatPanel[] {
		return this._stats.Panels();
	}

	private SetModeInternal( mode: EConsoleMode ): void {
		this._mode = mode;
		this.ChangedInternal();
	}

	private ChangedInternal(): void {
		for ( const listener of [...this._listeners] ) {
			listener();
		}
	}

	private StatInternal( args: string[], output: IConsoleOutput ): void {
		const name = ( args[0] ?? "" ).toLowerCase();

		if ( name === "startfile" ) {
			this._recording.Start( output, "trace" );
		} else if ( name === "stopfile" ) {
			void this._recording.Stop( output );
		} else if ( this._stats.Toggle( name ) ) {
			this.ChangedInternal();
		} else {
			output.Log( `Unknown stat: ${ args[0] ?? "" }` );
		}
	}
}

/** @deprecated Use EConsoleMode. */
export { EConsoleMode as ConsoleMode };

/** @deprecated Use IDevConsoleHost. */
export type { IDevConsoleHost as DevConsoleHost };

/** @deprecated Use CSDevConsole. */
export { CSDevConsole as DevConsole };
