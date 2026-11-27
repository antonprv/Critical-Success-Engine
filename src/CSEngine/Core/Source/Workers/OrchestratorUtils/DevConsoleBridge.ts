// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SetPageConsole } from "../../Engine/Core/PageUi";
import {
	CSDevConsole,
	EConsoleMode,
	type FTraceCapture,
} from "../../Engine/Diagnostics/Console/DevConsole";
import {
	EncodeTrace,
	TraceExtension,
	TraceFormat,
	type FHostTrace,
	type FResourceLoad,
} from "../../Engine/Diagnostics/CseTrace";
import { CSDiagnosticsAgent } from "../../Engine/Diagnostics/DiagnosticsAgent";
import {
	CSDiagnosticsHub,
	type IPortTarget,
} from "../../Engine/Diagnostics/DiagnosticsHub";
import {
	CheatsChannel, type FCheatsMessage,
} from "../../Engine/Services/CheatsService";

/** What the bridge needs of the page's channels (the engine's CSChannelHub). */
export interface ICheatChannels {
	Post( channel: string, payload: unknown ): void;
	On( channel: string, handler: ( payload: unknown ) => void ): () => void;
}

/** What the desktop shell's preload offers the console (ElectronShell). */
export interface IDesktopProfiler {
	/**
	 * Saves a trace into the project's Saved/Profiling; resolves to its path.
	 */
	SaveTrace?( name: string, bytes: Uint8Array ): Promise<string>;
	/**
	 * Starts and stops what only DevTools sees: collections, what they took.
	 */
	StartHostTrace?(): Promise<void>;
	/**
	 * `SyncEpoch`: when the page's sync call ran (its trace event sets the
	 * trace's clock); `Started`: when the recording started (epoch ms).
	 */
	StopHostTrace?( sync: { SyncEpoch: number; Started: number; } ): Promise<
		FHostTrace
	>;
	CollectGarbage?(): Promise<boolean>;
}

/** The workers the console links (the CSGameWorkers). */
export interface IConsoleWorkers {
	readonly RenderWorker: IPortTarget | null;
	OnGameplayWorkerStarted?: ( ( worker: Worker ) => void ) | undefined;
	readonly GameLogicWorker: IPortTarget;
	readonly UiWorker: IPortTarget;
	readonly PhysicsWorker: IPortTarget | null;
	readonly PhysicsRemote: boolean;
	readonly AudioWorker: IPortTarget | null;
	readonly SdfWorker: IPortTarget | null;
}

/** What the page offers the bridge (the window, in tests a stand-in). */
export interface IConsolePage {
	addEventListener(
		type: "keydown",
		listener: ( event: KeyboardEvent ) => void,
		capture: boolean
	): void;
	readonly cseDesktop: { Profiler?: IDesktopProfiler; } | undefined;
	fetch( url: string, init: RequestInit ): Promise<
		Pick<Response, "ok" | "text">
	>;
	/** Hands the file to the player (no desktop shell, no dev server). */
	Download( name: string, bytes: Uint8Array ): void;
	readonly Storage: Pick<Storage, "getItem" | "setItem"> | null;
	readonly Title: string;
	/** Page resource entries still retained by the browser. */
	Resources?(): FResourceLoad[];
}

const HistoryKey = "cse.console.history";

/** The browser's page as a ConsolePage. */
export function BrowserConsolePage(): IConsolePage {
	let storage: Storage | null = null;

	try {
		storage = window.localStorage;
	}
	catch {
		storage = null;
	}
	return {
		addEventListener: ( type, listener, capture ) => (
			window.addEventListener( type, listener, capture )
		),
		cseDesktop: ( window as Window
			& { cseDesktop?: { Profiler?: IDesktopProfiler; }; } ).cseDesktop,
		fetch: ( url, init ) => window.fetch( url, init ),
		Download: ( name, bytes ) => {
			const link = document.createElement( "a" );

			link.href = URL.createObjectURL( new Blob( [bytes as BlobPart] ) );
			link.download = name;
			link.click();
			URL.revokeObjectURL( link.href );
		},
		Storage: storage,
		Title: document.title,
		Resources: () => performance.getEntriesByType( "resource" ).map(
			( entry ) => {
				const resource = entry as PerformanceResourceTiming;

				return {
					Url: resource.name, Initiator: resource.initiatorType,
					Start: performance.timeOrigin + resource.startTime,
					Ms: resource.duration >= 0 ? resource.duration : null,
					TransferBytes: resource.transferSize,
					DecodedBytes: resource.decodedBodySize,
				};
			},
		),
	};
}

/**
 * The developer console on the page of a dev build: links every worker's
 * diagnostics (and the page's own), opens and closes on the console key (`~`,
 * before the game sees it), keeps the history, and saves what the profiler
 * recorded - through the desktop shell, else the dev server (both into the
 * project's Saved/Profiling), else as a download.
 */
export class CSDevConsoleBridge {
	public readonly Hub = new CSDiagnosticsHub();

	public readonly Console: CSDevConsole;

	private readonly _desktop: IDesktopProfiler | undefined;

	public constructor(
		workers: IConsoleWorkers,
		releaseKeys: () => void,
		private readonly _page: IConsolePage = BrowserConsolePage(),
		private readonly _binary = false,
	) {
		this._desktop = _page.cseDesktop?.Profiler;
		for ( const worker of [
			workers.RenderWorker, workers.GameLogicWorker, workers.UiWorker,
			// the desktop's native physics runs in another process: no port
			// there
			workers.PhysicsRemote ? null : workers.PhysicsWorker,
			workers.AudioWorker, workers.SdfWorker,
		] ) {
			if ( worker ) {
				this.Hub.Attach( worker );
			}
		}
		if ( !workers.RenderWorker ) {
			workers.OnGameplayWorkerStarted = ( worker ) => this.Hub.Attach( worker );
		}
		this.Hub.AttachAgent( new CSDiagnosticsAgent( "Main" ) );
		const storage = _page.Storage;

		this.Console = new CSDevConsole( {
			Hub: this.Hub,
			SaveTrace: ( capture, name ) => this.SaveInternal( capture, name ),
			OnTraceStart: () => this.StartHostInternal(),
			...this._desktop?.CollectGarbage
				? { CollectGarbage: () => this._desktop!.CollectGarbage!() }
				: {},
			LoadHistory: () => JSON.parse(
				storage?.getItem( HistoryKey ) ?? "[]",
			) as string[],
			SaveHistory: ( lines ) => storage?.setItem(
				HistoryKey,
				JSON.stringify( lines ),
			),
		} );
		let mode = this.Console.Mode;

		this.Console.OnChange( () => {
			// keys held when the console opens would stay pressed in the game
			if ( mode === EConsoleMode.Closed
				&& this.Console.Mode !== EConsoleMode.Closed ) {
				releaseKeys();
			}
			mode = this.Console.Mode;
		} );
		_page.addEventListener(
			"keydown",
			( event ) => this.OnKeyInternal( event ),
			true,
		);
		SetPageConsole( this.Console );
	}

	/**
	 * The game's cheats there are now: console commands the game logic runs.
	 */
	private readonly _cheats = new Set<string>();

	private _cheatRuns = 0;

	/**
	 * Links the game's cheats (CheatsService, over the engine's channels): the
	 * list the game logic sends becomes console commands, which run there; what
	 * they say back goes to the log.
	 */
	public LinkCheats( channels: ICheatChannels ): void {
		channels.On( CheatsChannel, ( payload ) => {
			const message = payload as FCheatsMessage;

			if ( message.Op === "result" ) {
				for ( const line of message.Lines ) {
					this.Console.Log( line );
				}
				return;
			}
			if ( message.Op !== "list" ) {
				return;
			}
			for ( const name of this._cheats ) {
				this.Console.Manager.RemoveCommand( name );
			}
			this._cheats.clear();
			for ( const cheat of message.Commands ) {
				this._cheats.add( cheat.Name );
				this.Console.Manager.AddCommand( {
					Name: cheat.Name,
					Help: `${ cheat.Help } (a cheat)`,
					Execute: ( args ) => channels.Post( CheatsChannel, {
						Op: "run", Id: ++this._cheatRuns, Name: cheat.Name,
						Args: args,
					} ),
				} );
			}
		} );
		// the game may have added its cheats before the page listened
		channels.Post( CheatsChannel, { Op: "list", Commands: [] } );
	}

	/** When the sync call ran (epoch ms; 0: not yet). */
	private _syncEpoch = 0;

	/**
	 * Starts what DevTools records, then makes the sync call: a function
	 * named cseTraceSync (Perf/HostProfile.mjs finds its trace event) made at
	 * run time, so no minifier renames it.
	 */
	private StartHostInternal(): void {
		const start = this._desktop?.StartHostTrace;

		if ( !start ) {
			return;
		}
		this._syncEpoch = 0;
		const sync = new Function(
			"record",
			"return function cseTraceSync() { record(); };",
		) as ( record: () => void ) => () => void;

		void start().then( () => setTimeout( sync( () => {
			this._syncEpoch = performance.timeOrigin + performance.now();
		} ) ) );
	}

	/**
	 * The console key, Unreal's (Tilde: the key left of 1), without modifiers.
	 */
	private OnKeyInternal( event: KeyboardEvent ): void {
		if ( event.code !== "Backquote" || event.repeat
			|| event.ctrlKey || event.altKey || event.metaKey
			|| event.shiftKey ) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		this.Console.Toggle();
	}

	private async SaveInternal( capture: FTraceCapture, name: string ): Promise<string> {
		const resources = this._page.Resources?.().filter(
			( resource ) => resource.Start + ( resource.Ms
				?? 0 ) <= capture.Ended,
		);
		const host = await this._desktop?.StopHostTrace?.( {
			SyncEpoch: this._syncEpoch, Started: capture.Started,
		} ) ?? null;
		const bytes = EncodeTrace( {
			Format: TraceFormat,
			Kind: "csetrace",
			Title: this._page.Title,
			Started: capture.Started,
			Ended: capture.Ended,
			Threads: capture.Threads,
			Bookmarks: capture.Bookmarks,
			...resources ? { Resources: resources } : {},
			Host: host,
		}, this._binary );
		const file = `${ name }${ TraceExtension }`;

		if ( this._desktop?.SaveTrace ) {
			return this._desktop.SaveTrace( file, bytes );
		}
		try {
			const response = await this._page.fetch(
				`/__cse/trace?name=${ encodeURIComponent( file ) }`,
				{
					method: "POST",
					body: bytes as BodyInit,
				},
			);

			if ( response.ok ) {
				return await response.text();
			}
		}
		catch {
			// no dev server: the download below
		}
		this._page.Download( file, bytes );
		return `Downloads/${ file }`;
	}
}

/** @deprecated Use ICheatChannels. */
export type { ICheatChannels as CheatChannels };

/** @deprecated Use IDesktopProfiler. */
export type { IDesktopProfiler as DesktopProfiler };

/** @deprecated Use IConsoleWorkers. */
export type { IConsoleWorkers as ConsoleWorkers };

/** @deprecated Use IConsolePage. */
export type { IConsolePage as ConsolePage };

/** @deprecated Use CSDevConsoleBridge. */
export { CSDevConsoleBridge as DevConsoleBridge };
