// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackendChoiceOf,
	CsModels,
	CsRenderer,
	CsScene,
	GpuInstanceUpload,
	InstanceUploadKind,
	ShouldBatch,
	type CsRendererOptions,
} from "@cse/render";
import { FMath } from "@cse/fastmath";
import { PerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import { Trace } from "../../Engine/Diagnostics/Trace";
import type { RenderMsg } from "../../Workers/Common/CommonEnums";
import type {
	CameraPose,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import type {
	MainToRenderMessage,
} from "../../Workers/Protocol/RenderProtocol";
import type { WorkerScene } from "../../Workers/Render/WorkerRender";
import { CsrGpuTiming } from "./CsrGpuTiming";

export { CsrRegistry } from "./CsrRegistry";

type Init = Extract<MainToRenderMessage, { type: RenderMsg.Init; }>;

/**
 * Uncapped: the canvas shown at most every this many ms. Frames between are
 * still drawn, into a target. Showing the canvas every frame waits on the
 * monitor, so t.MaxFPS cannot rise above the refresh.
 */
const UncappedShowMs = 4;

/** Submissions still on the GPU before another one starts. */
const GpuFramesInFlight = 2;

/**
 * The render worker's scene on CSRender: at the display's rate, or uncapped:
 * only when there is something new, with at most a few frames on the GPU.
 */
export class CsrWorkerScene implements WorkerScene {
	public readonly Perf = new PerfSamples();

	/** The scene: a new entity is drawn plain until its shader is compiled. */
	public readonly Csr: CsScene = new CsScene( {
		Basis: "blender",
		Compile: ( mesh ) => this._renderer.Compile( mesh, this.Csr ),
	} );

	private _uncapped = false;

	private _cooperativeTimer: ReturnType<typeof setTimeout> | null = null;

	private _dirty = true;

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

	/**
	 * The shared instance table for this scene's pools. WebGPU stores it;
	 * WebGL keeps it in a float texture. WebGL1 does not draw from it.
	 */
	public InstanceUpload: GpuInstanceUpload | null;

	private readonly _gpuTiming: CsrGpuTiming;

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _canvas: OffscreenCanvas,
		private readonly _frame: ( run: () => void ) => void = ( run ) => {
			self.requestAnimationFrame( run );
		},
	) {
		// the frame's parts as spans within "render" (the profiler nests them)
		_renderer.Timer = this.Perf;
		this._gpuTiming = new CsrGpuTiming( _renderer );
		this.InstanceUpload = _renderer.Backend === "WebGL1" ? null
			: new GpuInstanceUpload( InstanceUploadKind( _renderer.Backend ) );
	}

	/** Starts CSRender on the worker's canvas, as the page asked. */
	public static async Create(
		message: Init,
		options: CsRendererOptions = {},
	): Promise<CsrWorkerScene> {
		const renderer = await CsRenderer.Create( message.canvas, {
			Backend: BackendChoiceOf( message.gpu ?? null ),
			Antialias: message.antialias === "msaa",
			Fxaa: message.antialias === "fxaa",
			Gl1Hide: message.gl1Bare ? "all" : [],
			...options,
		} );
		const scene = new CsrWorkerScene( renderer, message.canvas );

		scene.Resize( message.width, message.height, message.devicePixelRatio );
		return scene;
	}

	public get GpuInfo(): Record<string, unknown> {
		const stats = this._renderer.BatchingActive
			? this._renderer.SubmissionStats : null;

		return {
			renderer: `CSRender (${ this._renderer.Backend })`,
			gpu: this._renderer.Gpu,
			width: this._canvas.width,
			height: this._canvas.height,
			uncappedPacing: this._uncapped ? "uncapped" : "display",
			rhiBatching: this._renderer.BatchingActive,
			...( stats ? {
				rhiCommands: stats.Commands,
				rhiSubmissions: stats.Submissions,
				rhiMaxPending: stats.MaxPending,
				rhiSubmitMs: stats.SubmitMs,
			} : {} ),
		};
	}

	public get Resources(): Record<string, number> {
		return this._renderer.Resources;
	}

	/** Whether its GPU draws instances (bare WebGL1: not). */
	public get Instancing(): boolean {
		return this._renderer.Instancing;
	}

	/** WebGPU submits every pool as one multi-draw. */
	public WantsBatch(): boolean {
		return ShouldBatch( this._renderer.Backend );
	}

	/**
	 * The model loaders on this renderer (three.js's: a chunk of their own).
	 */
	public Models(): Promise<CsModels> {
		return CsModels.Create( this._renderer );
	}

	public Resize( width: number, height: number, ratio: number ): void {
		this._renderer.Resize( width, height, ratio );
		this.Csr.SetAspect( width / FMath.Max( 1, height ) );
		this.Wake();
	}

	public SetClearColor( r: number, g: number, b: number ): void {
		this.Csr.SetClearColor( r, g, b );
	}

	public PoseCamera( pose: CameraPose ): void {
		this.Csr.PoseCamera( pose.transform, pose.fov );
	}

	/** r.VSync 0: t.MaxFPS, not the display. */
	public Uncap(): void {
		this.CancelCooperativeTurn();
		this._rhiWaiting = false;
		this._renderer.OnGpuProgress = this._resumeRhi;
		if ( !this._channel ) {
			const channel = new MessageChannel();

			channel.port1.onmessage = () => {
				if ( !this._uncapped ) {
					return;
				}
				this.Tick();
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
			this.CancelCooperativeTurn();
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

	public MeasureGpu( on: boolean ): void {
		this._gpuTiming.SetEnabled( on );
	}

	/** t.MaxFPS: the shortest frame (0: none). */
	private _minFrameMs = 0;

	/** Display loops started: only the newest runs. */
	private _loops = 0;

	public Compile( mesh: unknown ): Promise<void> {
		return this._renderer.Compile( mesh, this.Csr );
	}

	public async Warm(): Promise<void> {
		await this.Csr.Compiled;
		await this.Compile( this.Csr.Scene );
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
		this._dirty = true;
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
			this.Tick();
			this._frame( Loop );
		};

		this._frame( Loop );
	}

	/** One turn of the loop: the new game state, then a frame if it's time. */
	private Tick(): void {
		if ( this._uncapped ) {
			this.TickUncapped();
			return;
		}
		const more = this.Drain( 2 );

		if ( this._before!() === true ) {
			this._dirty = true;
			this._fresh = true;
		}
		if ( more ) {
			this.ScheduleCooperativeTurn();
		}
		if ( this._minFrameMs > 0 ) {
			const early = this._times[0]! + this._minFrameMs
				- performance.now();

			if ( early > 0 ) {
				return;
			}
		}
		this.Draw();
	}

	/**
	 * r.VSync 0. `t.MaxFPS` waits out only the remainder of its period.
	 * A frame that already took longer is not delayed. Two GPU submissions
	 * in flight block the next draw, and that wait does not tick the world.
	 */
	private TickUncapped(): void {
		if ( !this._before ) {
			this._kick();
			return;
		}
		const more = this.Drain( 2 );

		if ( this.HoldForMaxFps() ) {
			if ( more ) {
				this.ScheduleCooperativeTurn();
			}
			return;
		}
		const busy = this._renderer.GpuBusy( GpuFramesInFlight );

		Trace.SetWaiting( "gpu.backpressure", busy );
		if ( busy ) {
			this._rhiWaiting = true;
			if ( !this._renderer.GpuEvents ) {
				this.ScheduleCooperativeTurn();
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
			this.Draw();
		}
		if ( more ) {
			this.ScheduleCooperativeTurn();
		} else {
			this._kick();
		}
	}

	/**
	 * `t.MaxFPS`: true when this turn waits and must not tick. Above 2 ms the
	 * worker sleeps; the last 2 ms are a short park so 5000 fps is not rounded
	 * up to a 1 ms timer.
	 */
	private HoldForMaxFps(): boolean {
		if ( this._minFrameMs <= 0 || !( this._times[0]! > 0 ) ) {
			return false;
		}
		const early = this._times[0]! + this._minFrameMs - performance.now();

		Trace.SetWaiting( "render.cooperativeTimer", early > 0 );
		if ( early <= 0 ) {
			return false;
		}
		if ( early > 2 ) {
			this.ScheduleCooperativeTurn( early );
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
	private ScheduleCooperativeTurn( delay = 1 ): void {
		if ( this._cooperativeTimer === null ) {
			this._cooperativeTimer = setTimeout( () => {
				this._cooperativeTimer = null;
				if ( this._uncapped ) {
					this._kick();
				} else if ( this.Drain( 2 ) ) {
					this.ScheduleCooperativeTurn();
				}
			}, delay );
		}
	}

	private CancelCooperativeTurn(): void {
		clearTimeout( this._cooperativeTimer ?? undefined );
		this._cooperativeTimer = null;
		Trace.SetWaiting( "render.cooperativeTimer", false );
	}

	private Draw(): void {
		if ( this._loading ) {
			return;
		}
		this._dirty = false;
		const start = this.Perf.Begin();

		if ( this._times[0]! > 0 ) {
			this.Perf.Add( "frame", start - this._times[0]! );
			Trace.Frame( this._times[0]!, start );
		}
		this._times[0] = start;
		this._renderer.Render( this.Csr );
		// One scene draw includes every SDF/grass/shadow pass. Warm-up does
		// not reach this boundary, and failed draws retain the last history.
		this.InstanceUpload?.AdvanceFrame();
		this._after?.();
		this.Perf.End( "render", start );
		this._gpuTiming.RecordFrame( start );
		if ( this._fresh ) {
			if ( this._times[1]! > 0 ) {
				this.Perf.Add( "fresh", start - this._times[1]! );
			}
			this._times[1] = start;
			this._fresh = false;
		}
		const { Draws, Triangles } = this._renderer.Info;

		this.Perf.Add( "draws", Draws );
		this.Perf.Add( "triangles", Triangles );
	}
}
