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
import { CSPerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import type { ERenderMsg } from "../../Workers/Common/CommonEnums";
import type {
	FCameraPose,
	FProbeLightingSource,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import type {
	FMainToRenderMessage,
} from "../../Workers/Protocol/RenderProtocol";
import type { IWorkerScene } from "../../Workers/Render/WorkerRender";
import { CsrFrameScheduler } from "./CsrFrameScheduler";
import { CsrGpuTiming } from "./CsrGpuTiming";

export { CsrRegistry } from "./CsrRegistry";

type FRenderInitMessage = Extract<FMainToRenderMessage, { type: ERenderMsg.Init; }>;

type FSceneProbeLighting = NonNullable<Parameters<CsScene["SetProbeLighting"]>[0]>;
type FLoadedProbeLighting = FSceneProbeLighting & {
	field: FSceneProbeLighting["field"] & { visibility?: { atlas: FSceneProbeLighting["atlas"]; far: number; }; };
};

function DisposeProbeLighting( probes: FLoadedProbeLighting ): void {
	probes.atlas.dispose();
	probes.field.visibility?.atlas.dispose();
}

/**
 * The render worker's scene on CSRender: at the display's rate, or uncapped:
 * only when there is something new, with at most a few frames on the GPU.
 */
export class CsrWorkerScene implements IWorkerScene {
	public readonly Perf = new CSPerfSamples();

	/** The scene: a new entity is drawn plain until its shader is compiled. */
	public readonly Csr: CsScene = new CsScene( {
		Basis: "blender",
		Compile: ( mesh ) => this._renderer.Compile( mesh, this.Csr ),
	} );

	private readonly _scheduler: CsrFrameScheduler;

	private _models?: Promise<CsModels>;

	/**
	 * The shared instance table for this scene's pools. WebGPU stores it;
	 * WebGL keeps it in a float texture. WebGL1 does not draw from it.
	 */
	public InstanceUpload: GpuInstanceUpload | null;

	private readonly _gpuTiming: CsrGpuTiming;

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _canvas: OffscreenCanvas,
		frame: ( run: () => void ) => void = ( run ) => {
			self.requestAnimationFrame( run );
		},
	) {
		// the frame's parts as spans within "render" (the profiler nests them)
		_renderer.Timer = this.Perf;
		this._gpuTiming = new CsrGpuTiming( _renderer );
		this._scheduler = new CsrFrameScheduler(
			_renderer, this.Perf, this._gpuTiming, frame, () => this.DrawInternal(),
		);
		this.InstanceUpload = _renderer.Backend === "WebGL1" ? null
			: new GpuInstanceUpload( InstanceUploadKind( _renderer.Backend ) );
	}

	/** Starts CSRender on the worker's canvas, as the page asked. */
	public static async Create(
		message: FRenderInitMessage,
		options: CsRendererOptions = {},
	): Promise<CsrWorkerScene> {
		const renderer = await CsRenderer.Create( message.canvas, {
			Backend: BackendChoiceOf( message.gpu ?? null ),
			Antialias: message.antialias === "msaa",
			Fxaa: message.antialias === "fxaa",
			Gl1Hide: message.gl1Bare ? "all" : [],
			...options,
			RequireWebGPU: message.requireWebGpu === true,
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
			uncappedPacing: this._scheduler.Uncapped ? "uncapped" : "display",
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
		return this._models ??= CsModels.Create( this._renderer ).catch( error => {
			delete this._models;
			throw error;
		} );
	}

	public Resize( width: number, height: number, ratio: number ): void {
		this._renderer.Resize( width, height, ratio );
		this.Csr.SetAspect( width / FMath.Max( 1, height ) );
		this.Wake();
	}

	public LoadProbeLighting?: (
		source: FProbeLightingSource, signal: AbortSignal,
	) => Promise<FLoadedProbeLighting>;

	private _probeRequest?: AbortController;

	private _probeLighting?: FLoadedProbeLighting;

	public SetProbeLighting( source?: FProbeLightingSource ): void {
		this._probeRequest?.abort();
		delete this._probeRequest;
		this.Csr.SetProbeLighting( undefined );
		if ( this._probeLighting ) {
			DisposeProbeLighting( this._probeLighting );
		}
		delete this._probeLighting;
		if ( !source || !this.LoadProbeLighting ) {
			return;
		}

		const request = new AbortController();
		this._probeRequest = request;
		void this.LoadProbeLighting( source, request.signal ).then( probes => {
			if ( request.signal.aborted ) {
				DisposeProbeLighting( probes );
				return;
			}
			try {
				this.Csr.SetProbeLighting( probes );
				this._probeLighting = probes;
				this.Wake();
			} catch ( error ) {
				this.Csr.SetProbeLighting( undefined );
				DisposeProbeLighting( probes );
				throw error;
			}
		} )
			.catch( error => {
				if ( !request.signal.aborted ) {
					console.warn( "Baked probe field failed to load", error );
				}
			} );
	}

	public SetClearColor( r: number, g: number, b: number ): void {
		this.Csr.SetClearColor( r, g, b );
	}

	public PoseCamera( pose: FCameraPose ): void {
		this.Csr.PoseCamera( pose.transform, pose.fov );
	}

	public Uncap(): void {
		this._scheduler.Uncap();
	}

	public SetFrameLimit( vsync: boolean, maxFps: number ): void {
		this._scheduler.SetFrameLimit( vsync, maxFps );
	}

	public MeasureGpu( on: boolean ): void {
		this._gpuTiming.SetEnabled( on );
	}

	public Compile( mesh: unknown ): Promise<void> {
		return this._renderer.Compile( mesh, this.Csr );
	}

	public async Warm(): Promise<void> {
		await this.Csr.Compiled;
		await this.Compile( this.Csr.Scene );
	}

	public SetLoading( loading: boolean ): void {
		this._scheduler.SetLoading( loading );
	}

	public Post( task: () => void ): void {
		this._scheduler.Post( task );
	}

	public Drain( budget: number ): boolean {
		return this._scheduler.Drain( budget );
	}

	public Wake(): void {
		this._scheduler.Wake();
	}

	public RunRenderLoop(
		beforeRender: () => boolean | void, afterRender?: () => void,
	): void {
		this._scheduler.RunRenderLoop( beforeRender, afterRender );
	}

	private DrawInternal(): void {
		this._renderer.Render( this.Csr );
		// One scene draw includes every SDF/grass/shadow pass. Warm-up does
		// not reach this boundary, and failed draws retain the last history.
		this.InstanceUpload?.AdvanceFrame();
	}
}
