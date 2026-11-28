// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsRenderer } from "@cse/render";
import type { CSPerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import { Trace } from "../../Engine/Diagnostics/Trace";
import type { CsrGpuTiming } from "./CsrGpuTiming";

/**
 * Uncapped: the canvas shown at most every this many ms. Frames between are
 * still drawn, into a target. Showing the canvas every frame waits on the
 * monitor, so t.MaxFPS cannot rise above the refresh.
 */
const UncappedShowMs = 4;

/** Submissions still on the GPU before another one starts. */
const GpuFramesInFlight = 2;

/** Schedules frame preparation, shared scene draws, and cooperative work. */
export class CsrFrameScheduler {
	private _uncapped = false;

	private _cooperativeTimer: ReturnType<typeof setTimeout> | null = null;

	private _sleeping = false;

	private _rhiWaiting = false;

	/** Completion resumes admission; it must not manufacture a dirty frame. */
	private readonly _resumeRhi = (): void => {
		if ( this._rhiWaiting && this._uncapped ) {
			this._rhiWaiting = false;
			this._sleeping = false;
			Trace.Counter( "rhi.progress", this._renderer.Frame );
			this._kick();
		}
	};

	/** Uncapped: runs the loop again (set by Uncap). */
	private _kick!: () => void;

	private _channel: MessageChannel | null = null;

	/** t.MaxFPS: the shortest frame (0: none). */
	private _minFrameMs = 0;

	/** Display loops started: only the newest runs. */
	private _loops = 0;

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _perf: CSPerfSamples,
		private readonly _gpuTiming: CsrGpuTiming,
		private readonly _frame: ( run: () => void ) => void,
		private readonly _draw: () => void,
	) {
	}

	public get Uncapped(): boolean {
		return this._uncapped;
	}

	/** r.VSync 0: t.MaxFPS, not the display. */
	public Uncap(): void {
		this.CancelCooperativeTurnInternal();
		this._rhiWaiting = false;
		this._renderer.OnGpuProgress = this._resumeRhi;
		if ( !this._channel ) {
			const channel = new MessageChannel();

			channel.port1.onmessage = () => {
				if ( !this._uncapped ) {
					return;
				}
				this.TickInternal();
			};
			this._kick = () => channel.port2.postMessage( null );
			this._channel = channel;
		}
		this._uncapped = true;
		this._renderer.ShowEveryMs = UncappedShowMs;
		this._sleeping = false;
		if ( this._before ) {
			this._kick();
		}
	}

	/**
	 * The console's r.VSync and t.MaxFPS: at the display's rate or uncapped,
	 * and at most this many frames a second (0: no limit). Takes effect at
	 * once, on a loop already running too.
	 */
	public SetFrameLimit( vsync: boolean, maxFps: number ): void {
		this._minFrameMs = maxFps > 0 ? 1000 / maxFps : 0;
		if ( vsync === !this._uncapped ) {
			return;
		}
		if ( vsync ) {
			this.CancelCooperativeTurnInternal();
			this._renderer.OnGpuProgress = null;
			this._rhiWaiting = false;
			Trace.SetWaiting( "gpu.backpressure", false );
			this._uncapped = false;
			this._renderer.ShowEveryMs = 0;
			if ( this._before ) {
				// the uncapped loop stops by itself (nothing kicks it again)
				this.RunRenderLoop( this._before );
			}
			return;
		}
		this.Uncap();
	}

	private readonly _posted: Array<() => void> = [];

	private _loading = false;

	public SetLoading( loading: boolean ): void {
		if ( this._loading !== loading ) {
			this._loading = loading;
			this.Wake();
		}
	}

	/** Queues work onto the frame loop and wakes it. */
	public Post( task: () => void ): void {
		this._posted.push( task );
		this.Wake();
	}

	/** Runs up to `budget` posted tasks. True when some remain. */
	public Drain( budget: number ): boolean {
		let left = budget;

		while ( left > 0 && this._posted.length > 0 ) {
			this._posted.shift()!();
			left--;
		}
		return this._posted.length > 0;
	}

	public Wake(): void {
		Trace.SetWaiting( "render.noState", false );
		if ( this._sleeping ) {
			this._sleeping = false;
			this._kick();
		}
	}

	/** What brings a new game state (set by RunRenderLoop). */
	private _before: ( () => boolean | void ) | null = null;

	private _after: ( () => void ) | undefined;

	private _times = new Float64Array( 2 );

	private _fresh = false;

	public RunRenderLoop(
		beforeRender: () => boolean | void, afterRender?: () => void,
	): void {
		this._before = beforeRender;
		this._after = afterRender ?? this._after;
		if ( this._uncapped ) {
			this._kick();
			return;
		}
		const loop = ++this._loops;
		const Loop = (): void => {
			// r.VSync 0 came: the uncapped loop takes over (and a newer
			// display loop, if it came back since)
			if ( this._uncapped || loop !== this._loops ) {
				return;
			}
			this.TickInternal();
			this._frame( Loop );
		};

		this._frame( Loop );
	}

	/** One turn of the loop: the new game state, then a frame if it's time. */
	private TickInternal(): void {
		if ( this._uncapped ) {
			this.TickUncappedInternal();
			return;
		}
		const more = this.Drain( 2 );

		if ( this._before!() === true ) {
			this._fresh = true;
		}
		if ( more ) {
			this.ScheduleCooperativeTurnInternal();
		}
		if ( this._minFrameMs > 0 ) {
			const early = this._times[0]! + this._minFrameMs
				- performance.now();

			if ( early > 0 ) {
				return;
			}
		}
		this.DrawInternal();
	}

	/**
	 * r.VSync 0. `t.MaxFPS` waits out only the remainder of its period.
	 * A frame that already took longer is not delayed. Two GPU submissions
	 * in flight block the next draw, and that wait does not tick the world.
	 */
	private TickUncappedInternal(): void {
		if ( !this._before ) {
			this._kick();
			return;
		}
		const more = this.Drain( 2 );

		if ( this.HoldForMaxFpsInternal() ) {
			if ( more ) {
				this.ScheduleCooperativeTurnInternal();
			}
			return;
		}
		const busy = this._renderer.GpuBusy( GpuFramesInFlight );

		Trace.SetWaiting( "gpu.backpressure", busy );
		if ( busy ) {
			this._rhiWaiting = true;
			if ( !this._renderer.GpuEvents ) {
				this.ScheduleCooperativeTurnInternal();
			}
			return;
		}
		this._rhiWaiting = false;
		const fresh = this._before() === true;

		Trace.SetWaiting( "render.noState", !fresh );
		if ( !fresh && !more ) {
			this._sleeping = true;
			return;
		}
		this._sleeping = false;
		if ( fresh ) {
			this._fresh = true;
			this.DrawInternal();
		}
		if ( more ) {
			this.ScheduleCooperativeTurnInternal();
		} else {
			this._kick();
		}
	}

	/**
	 * `t.MaxFPS`: true when this turn waits and must not tick. Above 2 ms the
	 * worker sleeps; the last 2 ms are a short park so 5000 fps is not rounded
	 * up to a 1 ms timer.
	 */
	private HoldForMaxFpsInternal(): boolean {
		if ( this._minFrameMs <= 0 || !( this._times[0]! > 0 ) ) {
			return false;
		}
		const early = this._times[0]! + this._minFrameMs - performance.now();

		Trace.SetWaiting( "render.cooperativeTimer", early > 0 );
		if ( early <= 0 ) {
			return false;
		}
		if ( early > 2 ) {
			this.ScheduleCooperativeTurnInternal( early );
			return true;
		}
		const until = performance.now() + early;

		while ( performance.now() < until ) {
			// remainder under 2 ms
		}
		Trace.SetWaiting( "render.cooperativeTimer", false );
		return false;
	}

	/** One outstanding timer; a real yield even for a fractional deadline. */
	private ScheduleCooperativeTurnInternal( delay = 1 ): void {
		if ( this._cooperativeTimer === null ) {
			this._cooperativeTimer = setTimeout( () => {
				this._cooperativeTimer = null;
				if ( this._uncapped ) {
					this._kick();
				} else if ( this.Drain( 2 ) ) {
					this.ScheduleCooperativeTurnInternal();
				}
			}, delay );
		}
	}

	private CancelCooperativeTurnInternal(): void {
		clearTimeout( this._cooperativeTimer ?? undefined );
		this._cooperativeTimer = null;
		Trace.SetWaiting( "render.cooperativeTimer", false );
	}

	private DrawInternal(): void {
		if ( this._loading ) {
			return;
		}
		const start = this._perf.Begin();

		if ( this._times[0]! > 0 ) {
			this._perf.Add( "frame", start - this._times[0]! );
			Trace.Frame( this._times[0]!, start );
		}
		this._times[0] = start;
		this._draw();
		this._after?.();
		this._perf.End( "render", start );
		this._gpuTiming.RecordFrame( start );
		if ( this._fresh ) {
			if ( this._times[1]! > 0 ) {
				this._perf.Add( "fresh", start - this._times[1]! );
			}
			this._times[1] = start;
			this._fresh = false;
		}
		const { Draws, Triangles } = this._renderer.Info;

		this._perf.Add( "draws", Draws );
		this._perf.Add( "triangles", Triangles );
	}
}
