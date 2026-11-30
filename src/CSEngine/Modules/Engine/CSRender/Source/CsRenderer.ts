// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	HalfFloatType,
	Lighting,
	PMREMGenerator,
	RenderPipeline,
	UnsignedByteType,
	Vector2,
	WebGPURenderer,
	Color,
	Mesh,
	Scene as SceneClass,
	ShadowNode,
	RenderTarget as RenderTargetClass,
	type Camera,
	type RenderTarget,
	type Scene,
	type Texture,
} from "three/webgpu";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { pass, renderOutput } from "three/tsl";
import {
	ChooseBackend,
	RequireWebGPUBackend,
	type BackendChoice,
	type CsBackend,
	type GpuLike,
} from "./Backend";
import { MaxForwardLights } from "./CsLights";
import type { CsEnvironment, CsPassDraw, CsScene } from "./CsScene";
import { CpuMorph } from "./WebGL1/CpuMorph";
import { WebGL2On1, type Gl2On1Options } from "./WebGL1/Gl2On1";
import { WebGL1Renderer } from "./WebGL1/WebGL1Renderer";
import {
	beginBatch, endBatch, batchStats,
	type CommandDevice, type CommandBatchStats,
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUCommands.js";

/** The part of three.js's renderer CSRender drives (tests stand in for it). */
/**
 * What the passes before a frame need of three.js's renderer besides
 * (CsScene.Passes).
 */
interface PassRenderer {
	setRenderTarget( target: RenderTarget | null, cubeFace?: number,
		mipmap?: number ): void;
	getRenderTarget(): RenderTarget | null;
	getActiveCubeFace?(): number;
	getActiveMipmapLevel?(): number;
	_precompilationState?: {
		previousTarget: RenderTarget | null;
		previousCubeFace: number;
		previousMipmap: number;
	} | null;
	setClearColor( color: Color, alpha: number ): void;
	getClearColor( target: Color ): Color;
	getClearAlpha(): number;
	getDrawingBufferSize( target: Vector2 ): Vector2;
	render( scene: unknown, camera: unknown ): void;
}

export interface RendererLike {
	init(): Promise<unknown>;
	setPixelRatio( ratio: number ): void;
	setSize( width: number, height: number, updateStyle?: boolean ): void;
	render( scene: unknown, camera: unknown ): void;
	compileAsync(
		object: unknown,
		camera: unknown,
		scene: unknown,
	): Promise<void>;
	dispose(): void;
	readonly shadowMap: { enabled: boolean; };
	/**
	 * three.js's pipelines (after init): CSRender's fork makes them in the
	 * background when asked.
	 */
	readonly _pipelines?: {
		asyncPipelines: boolean;
		whenReady?(): Promise<void>;
	};
	readonly info: {
		render: { drawCalls: number; triangles: number; };
		/** three.js's counts and bytes of what the GPU holds. */
		memory?: Record<string, number>;
	};
	readonly backend: {
		readonly gl?: WebGL2RenderingContext;
		readonly device?: {
			queue: {
				onSubmittedWorkDone(): Promise<void>;
				submit?( commands: unknown[] ): void;
			};
			adapterInfo?: {
				vendor: string;
				architecture: string;
				description: string;
			};
		};
	};
}

/** What draws a scene's frames through passes (FXAA). */
export interface PipelineLike {
	render(): void;
	dispose(): void;
}

/**
 * How lights are drawn: Forward (every material loops over the lights drawn,
 * the MaxForwardLights most significant), Forward+ (clustered shading: the
 * view's clusters each list the point and spot lights reaching them, every
 * light drawn; WebGPU and WebGL2), or Auto: Forward+ once more than
 * MaxForwardLights are shown, Forward again at half as many (not back and
 * forth at the edge: each switch builds the materials again). No deferred.
 */
export type CsLighting = "Forward" | "ForwardPlus" | "Auto";

/** Point and spot lights Forward+ draws at most (its buffers' size). */
export const MaxClusteredLights = 1024;

export interface CsRendererOptions {
	Backend?: BackendChoice;
	/** Desktop games fail when WebGPU is unavailable. */
	RequireWebGPU?: boolean;
	/** How lights are drawn (CsLighting). Default "Auto". */
	Lighting?: CsLighting;
	/** Multisampled edges (the canvas's MSAA). */
	Antialias?: boolean;
	/** Edges smoothed by FXAA: one pass over the finished frame. */
	Fxaa?: boolean;
	/** Makes a scene's FXAA pipeline (tests make a stand-in). */
	MakePipeline?: ( three: RendererLike, scene: CsScene ) => PipelineLike;
	/** `navigator.gpu` (tests give another). */
	Gpu?: GpuLike | undefined;
	/** WebGL1: extensions to act as if the browser lacked (`?gl1ext=none`). */
	Gl1Hide?: Gl2On1Options["Hide"];
	/** Makes an environment's light (tests make a stand-in). */
	MakeEnvironment?: (
		three: RendererLike,
		environment: NonNullable<CsEnvironment>,
	) => Texture;
	/** Makes three.js's renderer (tests make a stand-in). */
	Make?: (
		parameters: Record<string, unknown>,
		backend: CsBackend,
	) => RendererLike;
}

/**
 * Times the parts of a frame (the profiler's nested spans): Begin gives a
 * start, End names what ran since it.
 */
export interface CsTimer {
	Begin(): number;
	End( name: string, begin: number ): void;
}

/** A frame's draw calls and triangles (one object, rewritten each frame). */
export interface CsRenderInfo {
	Draws: number;
	Triangles: number;
}

/** What three.js's backend keeps of its timestamp queries. */
interface GpuTimestamps {
	trackTimestamp?: boolean;
	hasFeature?( name: string ): boolean;
	timestampQueryPool?: {
		render?: { timestamps: Map<string, number>; } | null;
	};
}

/**
 * The context three.js would make for its framebuffer-target frames - on
 * the faster GPU of a laptop with two (as Babylon.js asked by default).
 */
const ContextAttributes = {
	alpha: true,
	depth: true,
	stencil: false,
	powerPreference: "high-performance",
} as const;

type Canvas = OffscreenCanvas | HTMLCanvasElement;

/** Whether the page runs on Windows (a worker has the navigator too). */
function OnWindows(): boolean {
	return /win/iu.test( globalThis.navigator?.platform ?? "" );
}

/** The canvas's WebGL context of a version (null where there is none). */
function Context(
	canvas: Canvas,
	version: "webgl2" | "webgl",
	antialias = false,
): unknown {
	return ( canvas as HTMLCanvasElement ).getContext(
		version,
		{ ...ContextAttributes, antialias },
	);
}

/** The room's light, prefiltered for every roughness (PMREM). */
function MakeEnvironment( three: RendererLike ): Texture {
	const generator = new PMREMGenerator( three as unknown as WebGPURenderer );
	// (before init, or a renderer without: a stand-in nobody reads)
	const pipelines = three._pipelines ?? { asyncPipelines: false };
	const background = pipelines.asyncPipelines;

	// drawn once, with pipelines made at once: with the background ones its
	// passes were skipped while theirs were not ready, and the environment
	// stayed black (no reflections on WebGPU)
	pipelines.asyncPipelines = false;
	try {
		return generator.fromScene( new RoomEnvironment(), 0.04 ).texture;
	} finally {
		pipelines.asyncPipelines = background;
		generator.dispose();
	}
}

/**
 * The scene drawn, its colours put out (tone mapping, sRGB), then FXAA over
 * them: FXAA wants the colours as they are shown.
 */
function MakeFxaa( three: RendererLike, scene: CsScene ): PipelineLike {
	const pipeline = new RenderPipeline( three as unknown as WebGPURenderer );

	pipeline.outputColorTransform = false;
	pipeline.outputNode = fxaa(
		renderOutput( pass( scene.Scene, scene.Camera ) ),
	);
	return pipeline;
}

function MakeThree(
	parameters: Record<string, unknown>,
	backend: CsBackend,
): RendererLike {
	return ( backend === "WebGL1"
		? new WebGL1Renderer( parameters )
		: new WebGPURenderer( parameters ) ) as unknown as RendererLike;
}

/**
 * CSRender's renderer: three.js's WebGPURenderer on a canvas (an
 * OffscreenCanvas in the render worker), on WebGPU or WebGL2 - or, in a
 * browser without either, its WebGL2 backend on WebGL1 with GLSL ES 1.00
 * shaders (Source/WebGL1). It also keeps
 * count of the frames still running on the GPU, so a loop that draws as fast
 * as it can never piles commands up faster than the GPU runs them: a fence
 * per frame on WebGL2, the queue's submitted work on WebGPU - never a
 * blocking read.
 */
export class CsRenderer {
	private readonly _gl: WebGL2RenderingContext | null;

	private readonly _fences: WebGLSync[] = [];

	/** WebGPU: frames submitted and not yet done. */
	private _submitted = 0;

	/** Optional scheduling notification, after a queue completion retires. */
	public OnGpuProgress: ( () => void ) | null = null;

	private readonly _gpuDone = (): void => {
		this._submitted--;
		this.OnGpuProgress?.();
	};

	/** The scenes' FXAA pipelines. */
	private readonly _pipelines = new Map<CsScene, PipelineLike>();

	/** The environments made for scenes, and of what. */
	private readonly _environments = new WeakMap<
		CsScene,
		{ Kind: CsEnvironment; Texture: Texture | null; }
	>();

	private constructor(
		private readonly _three: RendererLike,
		public readonly Backend: CsBackend,
		private readonly _makeEnvironment: NonNullable<
			CsRendererOptions["MakeEnvironment"]
		> = MakeEnvironment,
		private readonly _makePipeline: CsRendererOptions["MakePipeline"]
			| null = null,
		/** Whether the GPU draws instances (bare WebGL1: not). */
		public readonly Instancing = true,
		lighting: CsLighting = "Auto",
	) {
		this._gl = _three.backend.gl ?? null;
		this.SetLighting( lighting );
	}

	/** How lights are drawn, as asked (CsLighting). */
	private _wanted: CsLighting = "Auto";

	/** Whether Forward+ draws now. */
	private _clustered = false;

	/**
	 * How lights are drawn now: Forward or Forward+ (Auto decides each frame).
	 */
	public get Lighting(): "Forward" | "ForwardPlus" {
		return this._clustered ? "ForwardPlus" : "Forward";
	}

	/**
	 * How lights are drawn from now on; on WebGL1 Forward always (no compute).
	 */
	public SetLighting( lighting: CsLighting ): void {
		this._wanted = this.Backend === "WebGL1" ? "Forward" : lighting;
		this.ClusterInternal( this._wanted === "ForwardPlus" );
	}

	/**
	 * Forward+ on or off: three.js's lighting system for it (the materials
	 * built again).
	 */
	private ClusterInternal( on: boolean ): void {
		if ( on === this._clustered && this._lightingSet ) {
			return;
		}
		this._lightingSet = true;
		this._clustered = on;
		( this._three as unknown as { lighting: Lighting; } ).lighting = on
			? new ClusteredLighting( MaxClusteredLights )
			: new Lighting();
	}

	private _lightingSet = false;

	/**
	 * Auto: Forward+ past MaxForwardLights shown, Forward again at half as
	 * many.
	 */
	private ChooseInternal( scene: CsScene ): void {
		if ( this._wanted !== "Auto" ) {
			return;
		}
		const shown = scene.Lights.LocalShown;

		if ( !this._clustered && shown > MaxForwardLights ) {
			this.ClusterInternal( true );
		} else if ( this._clustered && shown <= MaxForwardLights / 2 ) {
			this.ClusterInternal( false );
		}
	}

	public static async Create(
		canvas: Canvas,
		options: CsRendererOptions = {},
	): Promise<CsRenderer> {
		const wanted = options.Backend ?? "auto";
		const gpu = "Gpu" in options ? options.Gpu : undefined;
		let backend = options.RequireWebGPU
			? await RequireWebGPUBackend( gpu )
			: await ChooseBackend( wanted, gpu );
		let instancing = true;
		const parameters: Record<string, unknown> = {
			canvas,
			antialias: options.Antialias ?? false,
			forceWebGL: backend !== "WebGPU",
		};

		if ( options.RequireWebGPU ) {
			parameters["getFallback"] = null;
		}

		// WebGPU's adapter on the faster GPU too - but on Windows, where the
		// browser ignores it (and warns): there the system's settings choose
		if ( !OnWindows() ) {
			parameters["powerPreference"] = "high-performance";
		}

		if ( backend === "WebGL2" ) {
			// the canvas says whether there is WebGL2 (and keeps no context
			// of a version it doesn't have); ours, on the faster GPU
			const gl2 = Context( canvas, "webgl2", options.Antialias ?? false );

			if ( gl2 ) {
				parameters["context"] = gl2;
			} else {
				backend = "WebGL1";
			}
		}
		if ( backend === "WebGL1" ) {
			const gl1 = Context( canvas, "webgl" ) as WebGLRenderingContext
				| null;

			if ( !gl1 ) {
				throw new Error( "CSRender: the browser has no WebGL" );
			}
			const context = WebGL2On1( gl1, { Hide: options.Gl1Hide ?? [] } );

			parameters["context"] = context;
			instancing = context.Caps.Instancing;
			// no multisampled targets; half floats where they can be drawn into
			parameters["antialias"] = false;
			parameters["outputBufferType"] = context.Caps.HalfFloatTarget
				? HalfFloatType
				: UnsignedByteType;
		}
		const three = ( options.Make ?? MakeThree )( parameters, backend );

		await three.init();
		// WebGPU: a pipeline a frame needs is made in the background, its
		// object drawn once it is ready - the frame never waits for a shader
		// (made at its first draw, an SDF world's shadow pipelines stopped the
		// frames for seconds as the scene started)
		if ( three._pipelines && backend === "WebGPU" ) {
			three._pipelines.asyncPipelines = true;
		}
		return new CsRenderer(
			three,
			backend,
			options.MakeEnvironment,
			options.Fxaa ? options.MakePipeline ?? MakeFxaa : null,
			instancing,
			options.Lighting ?? "Auto",
		);
	}

	/** The GPU that draws, as the browser names it ("" if it doesn't). */
	public get Gpu(): string {
		const gl = this._gl;

		if ( gl ) {
			const names = gl.getExtension( "WEBGL_debug_renderer_info" );

			return String(
				gl.getParameter(
					names ? names.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
				),
			);
		}
		const info = this._three.backend.device?.adapterInfo;

		return info
			? [ info.vendor, info.architecture, info.description ].filter(
				Boolean,
			).join( " " )
			: "";
	}

	/** three.js's renderer (the loaders ask it what the GPU takes). */
	public get Three(): RendererLike {
		return this._three;
	}

	private _viewportHeight = 1;

	/** The canvas's size in CSS pixels and the device's pixel ratio. */
	public Resize( width: number, height: number, ratio: number ): void {
		this._three.setPixelRatio( ratio );
		// an OffscreenCanvas has no style to change
		this._three.setSize( width, height, false );
		this._viewportHeight = Math.floor( height * ratio );
	}

	private _compiling: Promise<void> = Promise.resolve();

	private readonly _shadowCompiles = new Map<CsScene, {
		Node: ShadowNode; Scene: Scene; Target: RenderTarget;
	}>();

	/**
	 * Compiles an object's material for a scene (in parallel where the GPU
	 * can: KHR_parallel_shader_compile on WebGL2), without drawing it.
	 */
	public Compile( object: unknown, scene: CsScene ): Promise<void> {
		const pending = this._compiling.then( async () => {
			this.PrepareInternal( scene );
			await this._three.compileAsync(
				object, scene.Camera, scene.Scene,
			);
			if ( object instanceof Mesh && object.castShadow
				&& scene.Lights.Shadows && this.Backend !== "WebGL1" ) {
				await this.CompileShadowInternal( object, scene );
			}
			await this._three._pipelines?.whenReady?.();
		} );

		// SDF, pools and ordinary meshes share one renderer's mutable compiler.
		// A failed variant must not prevent the next queued variant compiling.
		this._compiling = pending.catch( () => undefined );
		return pending;
	}

	/**
	 * A stable override scene keeps live draws untouched between compiler
	 * turns.
	 */
	private async CompileShadowInternal( object: Mesh, scene: CsScene ): Promise<void> {
		let context = this._shadowCompiles.get( scene );

		if ( !context ) {
			const node = new ShadowNode(
				scene.Lights.Sun,
				scene.Lights.Sun.shadow,
			);
			const shadowScene = new SceneClass();

			shadowScene.overrideMaterial = node.getShadowMaterial();
			context = {
				Node: node,
				Scene: shadowScene,
				Target: new RenderTargetClass( 1, 1 ),
			};
			this._shadowCompiles.set( scene, context );
		}
		const light = scene.Lights.Sun;

		light.updateMatrixWorld();
		light.target.updateMatrixWorld();
		light.shadow.updateMatrices( light );
		const camera = light.shadow.camera.clone();

		camera.coordinateSystem = scene.Camera.coordinateSystem;
		camera.updateProjectionMatrix();
		const renderer = this._three as unknown as PassRenderer;
		const previous = renderer.getRenderTarget();
		const cubeFace = renderer.getActiveCubeFace?.() ?? 0;
		const mipmap = renderer.getActiveMipmapLevel?.() ?? 0;
		let compiling: Promise<void>;

		try {
			renderer.setRenderTarget( context.Target );
			// init has already finished. compileAsync captures this target
			// before its first yield, then restores it around each later
			// compiler turn.
			compiling = this._three.compileAsync(
				object,
				camera,
				context.Scene,
			);
			// Its first async work item can still hold the temporary target
			// in its exit snapshot. Restore the caller's state there too, so
			// a later compiler continuation cannot redirect live frames.
			const state = renderer._precompilationState;

			if ( state ) {
				state.previousTarget = previous;
				state.previousCubeFace = cubeFace;
				state.previousMipmap = mipmap;
			}
		} finally {
			renderer.setRenderTarget( previous, cubeFace, mipmap );
		}
		await compiling;
	}

	/** Times the parts of each frame (null: not timed). */
	public Timer: CsTimer | null = null;

	/** Opt-in synchronous encoding scope, flushed before queue mutations. */
	public SubmissionBatching = false;

	public get BatchingActive(): boolean {
		return this.SubmissionBatching && this.Backend === "WebGPU"
			&& !!this._three.backend.device?.queue.submit;
	}

	public get SubmissionStats(): CommandBatchStats | null {
		const device = this._three.backend.device;

		return this.BatchingActive
			? batchStats( device as CommandDevice<unknown> ) : null;
	}

	public Render( scene: CsScene ): void {
		const device = this.BatchingActive
			? this._three.backend.device as CommandDevice<unknown> : null;

		if ( device ) {
			beginBatch( device );
		}
		try {
			this.EncodeInternal( scene );
		} finally {
			// No encoder/canvas texture survives this synchronous scope,
			// including failed draws and passes that submitted partial work.
			if ( device ) {
				endBatch( device );
			}
		}
		const timer = this.Timer;
		const begin = timer?.Begin() ?? 0;

		this.FenceInternal();
		timer?.End( "render.fence", begin );
	}

	/** The same prepared pools, SDF layers and lights for warm-up and draws. */
	private PrepareInternal( scene: CsScene ): void {
		scene.ViewportHeight = this._viewportHeight;
		// shadows need depth textures compared on sampling: not on WebGL1
		this._three.shadowMap.enabled = scene.Lights.Shadows
			&& this.Backend !== "WebGL1";
		this.EnvironmentInternal( scene );
		for ( const before of scene.BeforeRender ) {
			before();
		}
		this.ChooseInternal( scene );
		// Forward: the most significant lights; Forward+: all of them
		scene.Lights.Select(
			scene.Camera.position,
			this._clustered ? null : MaxForwardLights,
		);
		if ( this.Backend === "WebGL1" ) {
			CpuMorph( scene.Scene );
		}
	}

	private EncodeInternal( scene: CsScene ): void {
		const timer = this.Timer;
		let begin = timer?.Begin() ?? 0;

		this.PrepareInternal( scene );
		if ( timer ) {
			timer.End( "render.prepare", begin );
			begin = timer.Begin();
		}
		if ( scene.Passes.length > 0 ) {
			const draw = this.PassDrawInternal();

			for ( const pass of scene.Passes ) {
				pass( draw );
			}
			if ( timer ) {
				timer.End( "render.passes", begin );
				begin = timer.Begin();
			}
		}
		const pipeline = this.PipelineInternal( scene );
		const target = this.UnshownInternal();

		if ( target ) {
			( this._three as unknown as PassRenderer ).setRenderTarget(
				target,
			);
		}
		if ( pipeline ) {
			pipeline.render();
		} else {
			this._three.render( scene.Scene, scene.Camera );
		}
		if ( target ) {
			( this._three as unknown as PassRenderer ).setRenderTarget( null );
		}
		if ( timer ) {
			timer.End( "render.draw", begin );
		}
	}

	/**
	 * Shown on the canvas at most this often (ms; 0: every frame). Uncapped -
	 * the measuring mode - draws thousands of frames a second, and a canvas
	 * shown that often stops the render worker while the compositor frees one
	 * of its buffers (its frames 10 ms apart were most of the 1 % and 0.1 %
	 * lows); the display shows 240 a second at most anyway. The frames between
	 * are drawn all the same, into a target of the canvas's size.
	 */
	public ShowEveryMs = 0;

	private _shownAt = Number.NEGATIVE_INFINITY;

	private _unshown: RenderTarget | null = null;

	private readonly _canvasSize = new Vector2();

	/** Where this frame goes when it isn't shown (null: the canvas). */
	private UnshownInternal(): RenderTarget | null {
		const now = performance.now();

		if ( this.ShowEveryMs <= 0
			|| now - this._shownAt >= this.ShowEveryMs ) {
			this._shownAt = now;
			return null;
		}
		const size = ( this._three as unknown as PassRenderer )
			.getDrawingBufferSize( this._canvasSize );

		if ( !this._unshown || this._unshown.width !== size.x
			|| this._unshown.height !== size.y ) {
			this._unshown?.dispose();
			this._unshown = new RenderTargetClass( size.x, size.y );
		}
		return this._unshown;
	}

	/**
	 * What a pass before the frame draws with: into a target of its own,
	 * cleared to nothing (0 in every channel), the frame's target and clear
	 * colour as they were after.
	 */
	private PassDrawInternal(): CsPassDraw {
		const three = this._three as unknown as PassRenderer;
		const size = three.getDrawingBufferSize( new Vector2() );

		return {
			Width: size.x,
			Height: size.y,
			Into: (
				target: RenderTarget,
				scene: Scene,
				camera: Camera,
			): void => {
				const was = three.getRenderTarget();
				const color = three.getClearColor( new Color() );
				const alpha = three.getClearAlpha();

				three.setRenderTarget( target );
				three.setClearColor( new Color( 0, 0, 0 ), 0 );
				three.render( scene, camera );
				three.setClearColor( color, alpha );
				three.setRenderTarget( was );
			},
		};
	}

	private readonly _info: CsRenderInfo = { Draws: 0, Triangles: 0 };

	/**
	 * Measures the GPU's time of each frame (WebGPU's timestamp queries; the
	 * device has them where the adapter does) or stops; true when it does.
	 */
	public MeasureGpu( on: boolean ): boolean {
		const backend = this._three.backend as GpuTimestamps;
		const can = this.Backend === "WebGPU"
			&& backend.hasFeature?.( "timestamp-query" ) === true;

		backend.trackTimestamp = on && can;
		return on && can;
	}

	/**
	 * The number three.js gave the last frame drawn (its timestamps go by it).
	 */
	public get Frame(): number {
		return ( this._three.info as { frame?: number; } ).frame ?? 0;
	}

	/**
	 * The GPU's milliseconds of each frame measured since the last call, as
	 * [frame, ms] (every pass of the frame summed: shadows, the passes, the
	 * scene).
	 */
	public async GpuFrames(): Promise<Array<[ number, number ]>> {
		const three = this._three as {
			resolveTimestampsAsync?( type: string ): Promise<unknown>;
		};

		await three.resolveTimestampsAsync?.( "render" );
		const timestamps = ( this._three.backend as GpuTimestamps )
			.timestampQueryPool?.render?.timestamps
				?? new Map<string, number>();
		const frames = new Map<number, number>();

		for ( const [ uid, ms ] of timestamps ) {
			const frame = Number( /:f(\d+)$/u.exec( uid )?.[1] ?? -1 );

			frames.set( frame, ( frames.get( frame ) ?? 0 ) + ms );
		}
		return [ ...frames ];
	}

	/**
	 * The last frame's draw calls and triangles: the same object each time
	 * (read every frame, so no new one per frame).
	 */
	public get Info(): Readonly<CsRenderInfo> {
		const render = this._three.info.render;

		this._info.Draws = render.drawCalls;
		this._info.Triangles = render.triangles;
		return this._info;
	}

	/**
	 * What the GPU holds (the profiler's gauges: a count that only grows
	 * leaks).
	 */
	public get Resources(): Record<string, number> {
		const memory = this._three.info.memory ?? {};
		const resources: Record<string, number> = {};

		for ( const name of [
			"geometries",
			"textures",
			"programs",
			"renderTargets",
			"uniformBuffers",
		] ) {
			resources[`Gpu.${ name }`] = memory[name] ?? 0;
		}
		resources["Memory.Gpu"] = memory["total"] ?? 0;
		const stats = this.SubmissionStats;

		if ( stats ) {
			resources["Rhi.commands"] = stats.Commands;
			resources["Rhi.submissions"] = stats.Submissions;
			resources["Rhi.maxPending"] = stats.MaxPending;
			resources["Rhi.submitMs"] = stats.SubmitMs;
		}
		return resources;
	}

	/** Queue completions can wake a scheduler; GL fences need polling. */
	public get GpuEvents(): boolean {
		return !this._gl && !!this._three.backend.device?.queue;
	}

	/** Whether `max` frames or more are still running on the GPU. */
	public GpuBusy( max: number ): boolean {
		const gl = this._gl;

		if ( gl ) {
			while ( this._fences.length > 0
				&& gl.getSyncParameter( this._fences[0]!, gl.SYNC_STATUS )
					=== gl.SIGNALED ) {
				gl.deleteSync( this._fences.shift()! );
			}
			return this._fences.length >= max;
		}
		return this._submitted >= max;
	}

	public Dispose(): void {
		this.OnGpuProgress = null;
		this._unshown?.dispose();
		for ( const fence of this._fences.splice( 0 ) ) {
			this._gl!.deleteSync( fence );
		}
		for ( const pipeline of this._pipelines.values() ) {
			pipeline.dispose();
		}
		for ( const context of this._shadowCompiles.values() ) {
			context.Node.dispose();
			context.Target.dispose();
		}
		this._shadowCompiles.clear();
		this._three.dispose();
	}

	/**
	 * The scene's environment light, made when it asks for another. Not on
	 * WebGL1: its prefiltering (PMREM) needs instancing, half floats and
	 * derivatives - the sky light and the lights stay.
	 */
	private EnvironmentInternal( scene: CsScene ): void {
		const wanted = this.Backend === "WebGL1" ? null : scene.Environment;
		const made = this._environments.get( scene );

		if ( ( made?.Kind ?? null ) === wanted ) {
			return;
		}
		made?.Texture?.dispose();
		const texture = wanted
			? this._makeEnvironment( this._three, wanted )
			: null;

		scene.Scene.environment = texture;
		this._environments.set( scene, { Kind: wanted, Texture: texture } );
	}

	/** A scene's FXAA pipeline (made on its first frame), or null: no FXAA. */
	private PipelineInternal( scene: CsScene ): PipelineLike | null {
		if ( !this._makePipeline ) {
			return null;
		}
		let pipeline = this._pipelines.get( scene );

		if ( !pipeline ) {
			pipeline = this._makePipeline( this._three, scene );
			this._pipelines.set( scene, pipeline );
		}
		return pipeline;
	}

	/** Marks the end of a frame's GPU work. */
	private FenceInternal(): void {
		const gl = this._gl;

		if ( gl ) {
			const fence = gl.fenceSync( gl.SYNC_GPU_COMMANDS_COMPLETE, 0 );

			if ( fence ) {
				this._fences.push( fence );
				gl.flush();
			}
			return;
		}
		const queue = this._three.backend.device?.queue;

		if ( queue ) {
			this._submitted++;
			// Rejection also retires the work (e.g. device loss); don't leave
			// an admission waiter asleep or create an unhandled rejection.
			void queue.onSubmittedWorkDone().then(
				this._gpuDone, this._gpuDone,
			);
		}
	}
}
