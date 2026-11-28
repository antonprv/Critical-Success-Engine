// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSPerfSamples, FPerfSummary } from "./PerfProbe";
import { Trace, type FThreadTrace } from "./Trace";
import { CSManagedTrace } from "./ManagedTrace";

/** The message that brings a worker its diagnostics port: `{ type, port }`. */
export const DiagnosticsInit = "cse:diagnostics";

/** What the page asks a thread over its diagnostics port. */
export type FToAgent =
	/** Stat overlays on or off: while on, a summary a few times a second. */
	| { Op: "stats"; On: boolean; }
	/** The profiler starts: record, and sample the gauges every so often. */
	| { Op: "trace-start"; GaugesEveryMs: number; }
	| { Op: "trace-stop"; }
	/** A console variable this thread may act on (r.VSync, t.MaxFPS). */
	| { Op: "set"; Name: string; Value: string; }
	/** memreport: the gauges now. */
	| { Op: "memory"; };

/** What a thread tells the page. */
export type FFromAgent =
	| {
		Op: "stats";
		Thread: string;
		Summary: Record<string, FPerfSummary>;
		Gauges: Record<string, number>;
	}
	| { Op: "trace"; Trace: FThreadTrace; }
	| { Op: "memory"; Thread: string; Gauges: Record<string, number>; };

export interface FAgentOptions {
	/** The thread's samples (frame, render, physics...): its stat lines. */
	Perf?: CSPerfSamples;
	/**
	 * The thread's sizes at a moment (entities, bodies, WASM heap bytes, GPU
	 * objects): the profiler graphs them to find what only grows.
	 */
	Gauges?: () => Record<string, number>;
	/** A console variable came (the thread ignores what isn't its own). */
	Set?( name: string, value: string ): void;
	StatsEveryMs?: number;
}

/**
 * What a scope that gets messages offers (a worker's self, the page's window).
 */
export interface IMessageScope {
	addEventListener(
		type: "message",
		listener: ( event: MessageEvent ) => void,
	): void;
}

/** Chromium's heap numbers, where it has them (not a standard). */
interface FChromiumMemory {
	usedJSHeapSize: number;
	totalJSHeapSize: number;
}

/**
 * A thread's end of the diagnostics link: answers the page's console (stat
 * overlays, the profiler, memreport, console variables) over a port of its
 * own, so no worker's protocol knows about it.
 */
export class CSDiagnosticsAgent {
	private _port: MessagePort | null = null;

	private _stats: ReturnType<typeof setInterval> | null = null;

	private _gauges: ReturnType<typeof setInterval> | null = null;

	private readonly _managed: CSManagedTrace | null;

	public constructor(
		private readonly _thread: string,
		/** What it reports: a worker fills it in as its parts start. */
		public readonly Options: FAgentOptions = {},
	) {
		Trace.Thread = _thread;
		this._managed = __DEV__ && ( _thread === "Physics"
			|| _thread === "GameLogic" ) ? new CSManagedTrace() : null;
	}

	/** Listens on the port the page sent. */
	public Connect( port: MessagePort ): void {
		this._port = port;
		port.onmessage = ( event: MessageEvent<FToAgent> ) => (
			this.Handle( event.data )
		);
	}

	/** The thread's gauges now, with the JS heap where the browser tells it. */
	public Gauges(): Record<string, number> {
		const memory = ( performance as unknown as {
			memory?: FChromiumMemory;
		} ).memory;

		return {
			...memory
				? {
					"Memory.JsHeapUsed": memory.usedJSHeapSize,
					"Memory.JsHeapTotal": memory.totalJSHeapSize,
				}
				: {},
			...this.Options.Gauges?.(),
		};
	}

	public Handle( message: FToAgent ): void {
		switch ( message.Op ) {
			case "stats":
				this.StatsInternal( message.On );
				break;
			case "trace-start":
				this._managed?.Flush();
				Trace.Start();
				this.SampleGaugesInternal();
				this._gauges = setInterval(
					() => this.SampleGaugesInternal(),
					message.GaugesEveryMs,
				);
				break;
			case "trace-stop": {
				clearInterval( this._gauges ?? undefined );
				this._gauges = null;
				this._managed?.Flush();
				const trace = Trace.Stop();

				trace.Script = String( globalThis.location?.href ?? "" );

				this.PostInternal(
					{ Op: "trace", Trace: trace },
					[trace.Events.buffer],
				);
				break;
			}
			case "set":
				this.Options.Set?.( message.Name, message.Value );
				break;
			case "memory":
				this.PostInternal( {
					Op: "memory", Thread: this._thread, Gauges: this.Gauges(),
				} );
				break;
		}
	}

	private StatsInternal( on: boolean ): void {
		clearInterval( this._stats ?? undefined );
		this._stats = null;
		if ( !on ) {
			return;
		}
		// what came before the overlay was on is not its
		this.Options.Perf?.Summary();
		this._stats = setInterval( () => this.PostInternal( {
			Op: "stats",
			Thread: this._thread,
			Summary: this.Options.Perf?.Summary() ?? {},
			Gauges: this.Gauges(),
		} ), this.Options.StatsEveryMs ?? 250 );
	}

	private SampleGaugesInternal(): void {
		const at = Trace.Now();

		for ( const [name, value] of Object.entries( this.Gauges() ) ) {
			Trace.Counter( name, value, at );
		}
	}

	private PostInternal( message: FFromAgent, transfer: Transferable[] = [] ): void {
		this._port?.postMessage( message, transfer );
	}
}

/**
 * Starts this thread's agent: it takes the port from the page's
 * `{ type: "cse:diagnostics", port }` message (the worker's own handlers
 * ignore that type).
 */
export function AttachDiagnostics(
	thread: string,
	options: FAgentOptions = {},
	scope: IMessageScope = self,
): CSDiagnosticsAgent {
	const agent = new CSDiagnosticsAgent( thread, options );

	scope.addEventListener( "message", ( event ) => {
		const data = event.data as { type?: unknown; port?: MessagePort; };

		if ( data?.type === DiagnosticsInit && data.port ) {
			agent.Connect( data.port );
		}
	} );
	return agent;
}

/** @deprecated Use FToAgent. */
export type { FToAgent as ToAgent };

/** @deprecated Use FFromAgent. */
export type { FFromAgent as FromAgent };

/** @deprecated Use FAgentOptions. */
export type { FAgentOptions as AgentOptions };

/** @deprecated Use IMessageScope. */
export type { IMessageScope as MessageScope };

/** @deprecated Use CSDiagnosticsAgent. */
export { CSDiagnosticsAgent as DiagnosticsAgent };
