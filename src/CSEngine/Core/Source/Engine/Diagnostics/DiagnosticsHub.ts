// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	DiagnosticsInit, type FFromAgent, type FToAgent,
} from "./DiagnosticsAgent";
import type { FPerfSummary } from "./PerfProbe";
import type { FThreadTrace } from "./Trace";

/** What a thread's stat summary says (the newest of each thread). */
export interface FThreadStats {
	Summary: Record<string, FPerfSummary>;
	Gauges: Record<string, number>;
	/** When it came (performance.now() of the page). */
	At: number;
}

/** Something a worker's diagnostics port can be sent to. */
export interface IPortTarget {
	postMessage( message: unknown, transfer: Transferable[] ): void;
}

/**
 * The page's end of the diagnostics links, one port per thread (the workers,
 * the page's own agent): it turns the stat overlays on and off and keeps the
 * newest summary of each thread, starts and stops the profiler's recording on
 * every thread at once and gathers what they recorded, asks for memory.
 */
export class CSDiagnosticsHub {
	private readonly _ports: MessagePort[] = [];

	private readonly _stats = new Map<string, FThreadStats>();

	private _traces: FThreadTrace[] | null = null;

	private _memory: { Thread: string; Gauges: Record<string, number>; }[]
		| null = null;

	private _statsOn = false;

	public constructor(
		private readonly _now: () => number = () => performance.now(),
	) {
	}

	/** The newest summary of each thread (stat overlays on). */
	public get Stats(): ReadonlyMap<string, FThreadStats> {
		return this._stats;
	}

	public get Threads(): number {
		return this._ports.length;
	}

	/** Links a worker (or the page's own agent through a target of its own). */
	public Attach( target: IPortTarget ): void {
		const channel = new MessageChannel();

		target.postMessage(
			{ type: DiagnosticsInit, port: channel.port2 },
			[channel.port2],
		);
		this.ListenInternal( channel.port1 );
	}

	/** Links an agent of this thread (the page's own). */
	public AttachAgent( agent: { Connect( port: MessagePort ): void; } ): void {
		const channel = new MessageChannel();

		agent.Connect( channel.port2 );
		this.ListenInternal( channel.port1 );
	}

	private ListenInternal( port: MessagePort ): void {
		port.onmessage = ( event: MessageEvent<FFromAgent> ) => (
			this.ReceiveInternal( event.data )
		);
		this._ports.push( port );
		if ( this._statsOn ) {
			port.postMessage( { Op: "stats", On: true } );
		}
	}

	public SetStats( on: boolean ): void {
		this._statsOn = on;
		if ( !on ) {
			this._stats.clear();
		}
		this.SendInternal( { Op: "stats", On: on } );
	}

	/** A console variable to every thread (each acts on its own). */
	public Set( name: string, value: string ): void {
		this.SendInternal( { Op: "set", Name: name, Value: value } );
	}

	public StartTrace( gaugesEveryMs = 100 ): void {
		this._traces = [];
		this.SendInternal( { Op: "trace-start", GaugesEveryMs: gaugesEveryMs } );
	}

	/**
	 * Stops the recording; what every thread recorded (those that answer in
	 * time).
	 */
	public async StopTrace( timeoutMs = 5000 ): Promise<FThreadTrace[]> {
		this._traces = [];
		this.SendInternal( { Op: "trace-stop" } );
		const traces = await this.GatherInternal( () => this._traces!, timeoutMs );

		this._traces = null;
		return traces;
	}

	/** Every thread's gauges now (memreport). */
	public async Memory(
		timeoutMs = 2000,
	): Promise<{ Thread: string; Gauges: Record<string, number>; }[]> {
		this._memory = [];
		this.SendInternal( { Op: "memory" } );
		const memory = await this.GatherInternal( () => this._memory!, timeoutMs );

		this._memory = null;
		return memory;
	}

	private ReceiveInternal( message: FFromAgent ): void {
		switch ( message.Op ) {
			case "stats":
				if ( this._statsOn ) {
					// a channel with nothing new keeps its last numbers
					this._stats.set( message.Thread, {
						Summary: {
							...this._stats.get( message.Thread )?.Summary,
							...message.Summary,
						},
						Gauges: message.Gauges,
						At: this._now(),
					} );
				}
				break;
			case "trace":
				this._traces?.push( message.Trace );
				break;
			case "memory":
				this._memory?.push( {
					Thread: message.Thread, Gauges: message.Gauges,
				} );
				break;
		}
	}

	/** Waits until every thread answered, or the time is up. */
	private GatherInternal<T>( list: () => T[], timeoutMs: number ): Promise<T[]> {
		const until = this._now() + timeoutMs;

		return new Promise( ( resolve ) => {
			const check = () => {
				if ( list().length >= this._ports.length
					|| this._now() >= until ) {
					resolve( [...list()] );
					return;
				}
				setTimeout( check, 10 );
			};

			check();
		} );
	}

	private SendInternal( message: FToAgent ): void {
		for ( const port of this._ports ) {
			port.postMessage( message );
		}
	}
}

/** @deprecated Use FThreadStats. */
export type { FThreadStats as ThreadStats };

/** @deprecated Use IPortTarget. */
export type { IPortTarget as PortTarget };

/** @deprecated Use CSDiagnosticsHub. */
export { CSDiagnosticsHub as DiagnosticsHub };
