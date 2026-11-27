// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSDiagnosticsHub } from "../DiagnosticsHub";
import { FpsBuckets, SummarizeFrames } from "../FrameStats";
import { ETraceKind, TraceStride, type FThreadTrace } from "../Trace";
import type { IConsoleOutput } from "./ConsoleManager";

/** What a finished recording becomes (CseTrace writes it to a file). */
export interface FTraceCapture {
	/** Epoch milliseconds. */
	Started: number;
	Ended: number;
	Threads: FThreadTrace[];
	Bookmarks: { At: number; Name: string; }[];
}

export interface IConsoleTraceHost {
	Hub: CSDiagnosticsHub;
	/** Saves a recording; says where it went. */
	SaveTrace( capture: FTraceCapture, name: string ): Promise<string>;
	/**
	 * A recording started (the host starts what it records itself: DevTools'
	 * collections).
	 */
	OnTraceStart?(): void;
	Clock?(): number;
}

/**
 * A frame's intervals from a recording: every Frame event of the thread that
 * draws.
 */
export function FrameIntervals( threads: readonly FThreadTrace[] ): number[] {
	const render = threads.find( ( thread ) => thread.Thread === "Render" )
		?? threads[0];
	const intervals: number[] = [];

	if ( !render ) {
		return intervals;
	}
	for ( let i = 0; i < render.Events.length; i += TraceStride ) {
		if ( render.Events[i] === ETraceKind.Frame ) {
			intervals.push( render.Events[i + 3]! );
		}
	}
	return intervals;
}

export class CSConsoleTrace {
	private _trace: {
		Started: number;
		Bookmarks: FTraceCapture["Bookmarks"];
		Purpose: "trace" | "fpschart";
	} | null = null;

	public constructor(
		private readonly _host: IConsoleTraceHost,
		private readonly _changed: () => void,
	) {
	}

	public get Recording(): boolean {
		return this._trace !== null;
	}

	public Start(
		output: IConsoleOutput,
		purpose: "trace" | "fpschart",
	): void {
		if ( this._trace ) {
			output.Log( "Trace is already recording." );
			return;
		}
		this._trace = {
			Started: this.ClockInternal(),
			Bookmarks: [],
			Purpose: purpose,
		};
		this._host.Hub.StartTrace();
		this._host.OnTraceStart?.();
		output.Log( purpose === "trace"
			? `Trace started (${ this._host.Hub.Threads } threads).`
			: "Started FPS chart." );
		this._changed();
	}

	public async Stop(
		output: IConsoleOutput,
		purpose: "trace" | "fpschart" = "trace",
	): Promise<void> {
		const trace = this._trace;

		if ( !trace || trace.Purpose !== purpose ) {
			output.Log(
				purpose === "trace"
					? "Trace is not recording."
					: "FPS chart is not recording.",
			);
			return;
		}
		this._trace = null;
		this._changed();
		const threads = await this._host.Hub.StopTrace();
		const capture: FTraceCapture = {
			Started: trace.Started, Ended: this.ClockInternal(), Threads: threads,
			Bookmarks: trace.Bookmarks,
		};

		if ( purpose === "fpschart" ) {
			this.DumpFpsChartInternal( capture, output );
			return;
		}
		const name =
			`Trace-${ new Date( trace.Started ).toISOString()
				.replace( /[:.]/gu, "-" ) }`;

		try {
			const where = await this._host.SaveTrace( capture, name );
			const seconds = ( ( capture.Ended - capture.Started ) / 1000 )
				.toFixed( 1 );

			output.Log(
				`Trace stopped: ${ threads.length } `
					+ `threads, ${ seconds } s. Saved to ${ where }`,
			);
		}
		catch ( error ) {
			output.Log(
				"Trace stopped, but could not be "
					+ `saved: ${ ( error as Error ).message }`,
			);
		}
	}

	/**
	 * Unreal's stopfpschart dump: the frame rate, its lows, the time in each
	 * band, the hitches.
	 */
	private DumpFpsChartInternal( capture: FTraceCapture, output: IConsoleOutput ): void {
		const intervals = FrameIntervals( capture.Threads );
		const summary = SummarizeFrames( intervals );

		output.Log( "--- Begin : FPS chart dump" );
		output.Log(
			`Time: ${ ( summary.DurationMs / 1000 ).toFixed( 2 ) } s  `
				+ `Frames: ${ summary.Frames }`,
		);
		output.Log(
			`Average FPS: ${ summary.AverageFps.toFixed( 1 ) }  `
				+ `(${ summary.AverageMs.toFixed( 2 ) } ms)`,
		);
		output.Log(
			`1% low: ${ summary.Low1Fps.toFixed( 1 ) } FPS  0.1% `
				+ `low: ${ summary.Low01Fps.toFixed( 1 ) } FPS  `
				+ `Longest: ${ summary.LongestMs.toFixed( 2 ) } ms`,
		);
		for ( const bucket of FpsBuckets( intervals ) ) {
			const range = bucket.ToFps === Infinity
				? `${ bucket.FromFps } - inf`
				: `${ bucket.FromFps } - ${ bucket.ToFps }`;

			output.Log(
				`Bucket: ${ range }  Count: ${ bucket.Frames }  `
					+ `Time: ${ bucket.TimePercent.toFixed( 2 ) } %`,
			);
		}
		output.Log( `Total hitch count:  ${ summary.Hitches }` );
		output.Log( "--- End" );
	}

	private ClockInternal(): number {
		return this._host.Clock?.() ?? Date.now();
	}

	public Status( output: IConsoleOutput ): void {
		if ( !this._trace ) {
			output.Log( "Trace is not recording." );
			return;
		}
		const seconds = ( ( this.ClockInternal() - this._trace.Started ) / 1000 )
			.toFixed( 1 );

		output.Log( `Trace recording for ${ seconds } s.` );
	}

	public Bookmark( args: string[], output: IConsoleOutput ): void {
		if ( !this._trace ) {
			output.Log( "Trace is not recording." );
			return;
		}
		this._trace.Bookmarks.push(
			{ At: this.ClockInternal(), Name: args.join( " " ) || "Bookmark" },
		);
	}
}

/** @deprecated Use FTraceCapture. */
export type { FTraceCapture as TraceCapture };

/** @deprecated Use IConsoleTraceHost. */
export type { IConsoleTraceHost as ConsoleTraceHost };

/** @deprecated Use CSConsoleTrace. */
export { CSConsoleTrace as ConsoleTrace };
