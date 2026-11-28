// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { Trace } from "./Trace";

/**
 * A channel's numbers since the last Summary: for the console's stat overlays.
 */
export interface FPerfSummary {
	Average: number;
	Max: number;
	Last: number;
	Count: number;
}

/**
 * What a thread measured, for the perf harness (Perf/Run.mjs): samples per
 * channel ("frame", "render", "physics"...) in fixed rings, so measuring costs
 * a performance.now() and an array write, never an allocation. The harness
 * reads them with `__csePerf.Take()` in each worker (Playwright's
 * worker.evaluate). While the profiler records (Trace), spans and samples go
 * into the trace too; and a running sum feeds the console's stat overlays.
 */
export class CSPerfSamples {
	private readonly _channels = new Map<string, {
		Values: Float64Array;
		Next: number;
		Count: number;
		Sum: number;
		Summed: number;
		Max: number;
	}>();

	public constructor(
		private readonly _capacity = 16384,
		private readonly _now: () => number = () => performance.now(),
	) {
	}

	public Add( channel: string, value: number ): void {
		this.SampleInternal( channel, value );
		Trace.Counter( channel, value );
	}

	private SampleInternal( channel: string, value: number ): void {
		let ring = this._channels.get( channel );

		if ( !ring ) {
			ring = {
				Values: new Float64Array( this._capacity ),
				Next: 0,
				Count: 0,
				Sum: 0,
				Summed: 0,
				Max: 0,
			};
			this._channels.set( channel, ring );
		}
		ring.Values[ring.Next] = value;
		ring.Next = ( ring.Next + 1 ) % this._capacity;
		ring.Count = FMath.Min( ring.Count + 1, this._capacity );
		ring.Sum += value;
		ring.Summed++;
		ring.Max = FMath.Max( ring.Max, value );
	}

	/** Starts a span: pass what it returns to End. */
	public Begin(): number {
		return this._now();
	}

	/** Ends a span: its length (ms) becomes a sample of the channel. */
	public End( channel: string, begin: number ): void {
		const end = this._now();

		this.SampleInternal( channel, end - begin );
		Trace.Span( channel, begin, end );
	}

	/**
	 * Every channel's average, maximum and last sample since the last call (the
	 * stat overlays ask a few times a second); channels with nothing new are
	 * left out.
	 */
	public Summary(): Record<string, FPerfSummary> {
		const summary: Record<string, FPerfSummary> = {};

		for ( const [name, ring] of this._channels ) {
			if ( ring.Summed === 0 ) {
				continue;
			}
			summary[name] = {
				Average: ring.Sum / ring.Summed,
				Max: ring.Max,
				Last: ring.Values[( ring.Next - 1 + this._capacity )
					% this._capacity]!,
				Count: ring.Summed,
			};
			ring.Sum = 0;
			ring.Summed = 0;
			ring.Max = 0;
		}
		return summary;
	}

	/** Every channel's samples, oldest first; the rings start empty again. */
	public Take(): Record<string, number[]> {
		const taken: Record<string, number[]> = {};

		for ( const [name, ring] of this._channels ) {
			if ( ring.Count === 0 ) {
				continue;
			}
			const first = ( ring.Next
				- ring.Count
				+ this._capacity ) % this._capacity;
			const values: number[] = [];

			for ( let i = 0; i < ring.Count; i++ ) {
				values.push( ring.Values[( first + i ) % this._capacity]! );
			}
			taken[name] = values;
			ring.Count = 0;
		}
		return taken;
	}
}

/** What a thread offers the harness. */
export interface IPerfProbeGlobal {
	Thread: string;
	Take(): Record<string, number[]>;
	/** Facts that are not per-frame samples (draw calls, memory...). */
	Info(): Record<string, unknown>;
}

/** Puts a thread's samples where the harness looks: globalThis.__csePerf. */
export function ExposePerf(
	thread: string,
	samples: CSPerfSamples,
	info: () => Record<string, unknown> = () => ( {} ),
): void {
	const probe: IPerfProbeGlobal = {
		Thread: thread,
		Take: () => samples.Take(),
		Info: info,
	};
	( globalThis as unknown as {
		__csePerf: IPerfProbeGlobal;
	} ).__csePerf = probe;
}

/** @deprecated Use FPerfSummary. */
export type { FPerfSummary as PerfSummary };

/** @deprecated Use IPerfProbeGlobal. */
export type { IPerfProbeGlobal as PerfProbeGlobal };

/** Legacy constructor name. Same function as {@link CSPerfSamples}. */
export { CSPerfSamples as PerfSamples };
