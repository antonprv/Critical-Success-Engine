// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackendChoiceOf,
	CreateStaticModelDraw,
	CsInstances,
	CsModels,
	CsRenderer,
	CsScene,
	DrawQueue,
	GpuInstanceUpload,
	InstanceUploadKind,
	PipelineBatch,
	ShouldBatch,
	type CsInstanceInfo,
	type CsModel,
	type CsRendererOptions,
	type CsShape,
} from "@cse/render";
import { FMath } from "@cse/fastmath";
import { DoubleSide, type Material } from "three/webgpu";
import { PerfSamples } from "../../Engine/Diagnostics/PerfProbe";
import { Trace } from "../../Engine/Diagnostics/Trace";
import { PhysicsPoseBindings } from "../../Workers/Render/PhysicsPoseBindings";
import type {
	PhysicsSnapshotWindow,
} from "../../Workers/Render/PhysicsSnapshotWindow";
import { Logger } from "../../Logging/Logger";
import { RendMesh, type RenderMsg } from "../../Workers/Common/CommonEnums";
import type {
	CameraPose,
	MeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	PhysicsBindingStride,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import type {
	MainToRenderMessage,
} from "../../Workers/Protocol/RenderProtocol";
import {
	TRANSFORM_STRIDE,
	type FlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import type {
	WorkerRegistry,
	WorkerScene,
} from "../../Workers/Render/WorkerRender";

type Tuple3 = [number, number, number];
type Init = Extract<MainToRenderMessage, { type: RenderMsg.Init; }>;

/** Keep legacy mesh-local geometry while its world pose uses Blender axes. */
function WriteMeshPose( source: ArrayLike<number>, at: number, target: number[] | Float64Array, to: number ): void {
	const x = source[at + 3]!;
	const y = source[at + 4]!;
	const z = source[at + 5]!;
	const w = source[at + 6]!;
	const s = Math.SQRT1_2;
	target[to] = source[at]!;
	target[to + 1] = source[at + 1]!;
	target[to + 2] = source[at + 2]!;
	target[to + 3] = ( x + w ) * s;
	target[to + 4] = ( y + z ) * s;
	target[to + 5] = ( z - y ) * s;
	target[to + 6] = ( w - x ) * s;
}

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

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _canvas: OffscreenCanvas,
		private readonly _frame: ( run: () => void ) => void = ( run ) => {
			self.requestAnimationFrame( run );
		},
	) {
		// the frame's parts as spans within "render" (the profiler nests them)
		_renderer.Timer = this.Perf;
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

	/** r.GpuTime: whether the GPU's frame times go into the trace. */
	private _gpu = false;

	/** When each frame measured on the GPU began here, by three.js's number. */
	private readonly _gpuStarts = new Map<number, number>();

	private _resolving = false;

	public MeasureGpu( on: boolean ): void {
		this._gpu = this._renderer.MeasureGpu( on );
		this._gpuStarts.clear();
	}

	/**
	 * Every 16 frames, the GPU's times of those drawn so far, each a "gpu"
	 * span from its frame's start (one read at a time; a frame whose time
	 * never comes is dropped).
	 */
	private GpuSpans( start: number ): void {
		this._gpuStarts.set( this._renderer.Frame, start );
		if ( this._gpuStarts.size < 16 || this._resolving ) {
			return;
		}
		this._resolving = true;
		void this._renderer.GpuFrames().then( ( frames ) => {
			for ( const [ frame, ms ] of frames ) {
				const at = this._gpuStarts.get( frame );

				if ( at !== undefined ) {
					Trace.Span( "gpu", at, at + ms );
					this._gpuStarts.delete( frame );
				}
			}
			if ( this._gpuStarts.size > 256 ) {
				this._gpuStarts.clear();
			}
		} )
			.finally( () => {
				this._resolving = false;
			} );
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
		if ( this._gpu ) {
			this.GpuSpans( start );
		}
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

/**
 * A primitive: a shape with sizes that one pool (one InstancedMesh) draws
 * for every entity that has it.
 */
type Primitive = Exclude<
	MeshDescriptor,
	{ shape: RendMesh.Triangles | RendMesh.Gltf | RendMesh.Light; }
>;

/**
 * Where an entity is drawn: an instance of a pool; the scene's own entity (a
 * triangle soup, a model); or a model still loading (the token tells a
 * spawn that came after it).
 */
type Entry =
	| { Pool: CsInstances; Slot: number; Release?: () => void; }
	| { Own: true; }
	| { Light: true; }
	| { Loading: true; Pose: FlatTransform; };

const DefaultColor: Tuple3 = [ 0.75, 0.78, 0.82 ];

/** What changed in a pool, to the GPU. */
const FlushPool = ( pool: CsInstances ): void => pool.Flush();

/**
 * The engine's entities in a CsScene:
 * primitives of one shape and size share one pool of instances (one draw
 * call for all). Bound triangle soups and eligible static models use private
 * instance draws. Other models remain scene-owned. Models are loaded once per
 * address; their completed spawn is reported through
 * {@link OnGltfLoaded}).
 */
export class CsrRegistry implements WorkerRegistry {
	public OnGltfLoaded?: ( entityId: number ) => void;

	public Dispatch?: ( run: () => void ) => void;

	private readonly _entries = new Map<number, Entry>();

	/**
	 * The entries again by the entity's slot (the logic's pose slot: dense,
	 * its own while it lives) and its id: a frame names its poses by slot,
	 * read by index - no lookup a pose.
	 */
	private readonly _bySlot: ( Entry | undefined )[] = [];

	private readonly _idBySlot: number[] = [];

	private readonly _slotOf = new Map<number, number>();

	private readonly _physicsBindings = new PhysicsPoseBindings();

	private _logicPoses = new Float64Array( 0 );

	private _direct = new Uint8Array( 0 );

	private readonly _sampledPose = new Float64Array( 7 );

	private readonly _drawPose = new Float64Array( 7 );

	private _directCount = 0;

	private _applied = 0;

	private _restored = 0;

	public BindPhysicsPoses( records: Float64Array, count: number ): void {
		for ( let i = 0; i < count; i++ ) {
			this.RestoreLogicPose( records[i * PhysicsBindingStride]! );
		}
		this._physicsBindings.Update( records, count );
	}

	/** Only the diagnostic direct channel retains a separate fallback pose. */
	private SeedLogicPose(
		slot: number, pose: ArrayLike<number>, offset: number,
	): void {
		if ( !this._directPhysics ) {
			return;
		}
		if ( slot >= this._direct.length ) {
			const capacity = Math.max( slot + 1, this._direct.length * 2, 64 );
			const poses = new Float64Array( capacity * 7 );
			const direct = new Uint8Array( capacity );

			poses.set( this._logicPoses );
			direct.set( this._direct );
			this._logicPoses = poses;
			this._direct = direct;
		}
		for ( let k = 0; k < 7; k++ ) {
			this._logicPoses[slot * 7 + k] = pose[offset + k]!;
		}
	}

	private RestoreLogicPose( slot: number ): void {
		if ( this._direct[slot] === 1 ) {
			this.SetPose( slot, this._logicPoses, slot * 7 );
			this._direct[slot] = 0;
			this._directCount--;
			this._restored++;
		}
	}

	/** Called after fallback deltas and before releasing this frame's lease. */
	public ApplyPhysicsPoses(
		snapshots: PhysicsSnapshotWindow, frameId: number, epoch: number,
		logicalStep: number, rawStep: number,
	): void {
		if ( !this._directPhysics ) {
			return;
		}
		const bindings = this._physicsBindings;
		const slots = bindings.Slots;
		const records = bindings.Records;
		const poses = snapshots.PreparePoses(
			frameId, epoch, logicalStep, rawStep, this._blenderPoses,
		);
		let applied = 0;

		for ( let i = 0; i < bindings.Count; i++ ) {
			const slot = slots[i]!;
			const id = this._idBySlot[slot]!;

			if ( poses
				&& this.HasPhysicsMesh( slot, id )
				&& poses.WriteBoundPose(
					slot, id, records, slot * ( PhysicsBindingStride - 1 ),
					this._sampledPose, 0,
				) ) {
				this.SetPose( slot, this._sampledPose, 0 );
				if ( this._direct[slot] === 0 ) {
					this._direct[slot] = 1;
					this._directCount++;
				}
				applied++;
			} else {
				this.RestoreLogicPose( slot );
			}
		}
		this._applied += applied;
	}

	private HasPhysicsMesh( slot: number, id: number | undefined ): boolean {
		const entry = this._bySlot[slot];

		return !!entry && this._idBySlot[slot] === id
			&& !( "Loading" in entry ) && !( "Light" in entry );
	}

	/**
	 * Neither a loading model nor a recycled slot can receive a direct pose.
	 */
	public CanUsePhysicsPose(
		slot: number, id: number, version: number, epoch: number,
		logicalStep: number, rawStep: number,
	): boolean {
		return this.HasPhysicsMesh( slot, id )
			&& this._physicsBindings.CanSample(
				slot, id, version, epoch, logicalStep, rawStep,
			);
	}

	/** Diagnostic query only, never a per-frame scan. */
	public get PhysicsPoseResources(): Record<string, number> {
		let confirmed = 0;
		let ready = 0;

		for ( let slot = 0; slot < this._bySlot.length; slot++ ) {
			if ( this._physicsBindings.IsConfirmed( slot ) ) {
				confirmed++;
				if ( this.HasPhysicsMesh(
					slot,
					this._physicsBindings.EntityId( slot ),
				) ) {
					ready++;
				}
			}
		}
		return {
			"PhysicsBindings.confirmed": confirmed,
			"PhysicsBindings.ready": ready,
			"PhysicsPoses.active": this._directCount,
			"PhysicsPoses.applied": this._applied,
			"PhysicsPoses.restored": this._restored,
		};
	}

	/** An entity's entry, by id and by its slot. */
	private SetEntry( id: number, entry: Entry ): void {
		this._entries.set( id, entry );
		const slot = this._slotOf.get( id );

		if ( slot !== undefined ) {
			this._bySlot[slot] = entry;
		}
	}

	private readonly _pools = new Map<string, CsInstances>();

	/** Private triangle draws never enter the shared geometry arena/batch. */
	private readonly _triangles = new Set<CsInstances>();

	/** Owned model draws retain their own geometry and surface material. */
	private readonly _modelDraws = new Set<CsInstances>();

	private readonly _cull = ( pool: CsInstances ): void => {
		pool.Cull( this._scene.Camera );
	};

	private readonly _queue = new DrawQueue();

	private _batch: PipelineBatch | null = null;

	private readonly _drawn: CsInstances[] = [];

	private _drawnCount = 0;

	private readonly _batchPools: CsInstances[] = [];

	private readonly _submit = ( pool: CsInstances ): void => {
		this._drawn[this._drawnCount] = pool;
		this._queue.Push( 1, pool.DrawMesh, 0, 0, false );
		this._drawnCount++;
	};

	private readonly _settle = ( pool: CsInstances ): void => {
		pool.Settle();
	};

	private readonly _models = new Map<string, Promise<CsModel>>();

	private _loaders: Promise<CsModels> | null = null;

	/** Load a shared model before spawning its draws. Failed loads may be retried. */
	public PrepareModel( url: string ): Promise<CsModel> {
		const existing = this._models.get( url );

		if ( existing ) {
			return existing;
		}
		this._loaders ??= this._makeModels().catch( ( error: unknown ) => {
			this._loaders = null;
			throw error;
		} );
		const model = this._loaders.then( ( loaders ) => loaders.Load( url ) )
			.catch( ( error: unknown ) => {
				this._models.delete( url );
				throw error;
			} );

		this._models.set( url, model );
		return model;
	}

	public constructor(
		private readonly _scene: CsScene,
		private readonly _makeModels: () => Promise<CsModels>,
		/** Pools of instances; without instancing, a mesh per primitive. */
		private readonly _pooled = true,
		private readonly _directPhysics = false,
		private readonly _upload: GpuInstanceUpload | null = null,
		/** Worker input uses Blender poses. Direct legacy callers can omit this. */
		private readonly _blenderPoses = false,
	) {
		// what changed in the pools goes to the GPU once, before a frame,
		// then the camera drops slots that are wholly outside (forEach with
		// a kept callback: no iterator a frame)
		_scene.BeforeRender.push( () => {
			this._pools.forEach( FlushPool );
			this._triangles.forEach( FlushPool );
			this._modelDraws.forEach( FlushPool );
			// A stopped instance still uploads its settled previous matrix.
			this._upload?.Publish();
			this._pools.forEach( this._cull );
			this._triangles.forEach( this._cull );
			this._modelDraws.forEach( this._cull );
			// A frozen WebGPU render bundle stops drawing these pools after a
			// few seconds (third-person and top-down, 2026-11-07). Record it
			// again every frame until a replay keeps the same picture.
			this._scene.StaticBundle.needsUpdate = true;
			this._pools.forEach( this._settle );
			this._triangles.forEach( this._settle );
			this._modelDraws.forEach( this._settle );
			this._queue.Clear();
			this._drawnCount = 0;
			this._pools.forEach( this._submit );
			this._queue.Sort();
			const order = this._queue.Order;

			this._scene.Commands.Clear();
			for ( let i = 0; i < this._queue.Count; i++ ) {
				const pool = this._drawn[order[i]!]!;

				pool.Mesh.renderOrder = i;
				this._scene.Commands.Push( pool.Span!, pool.Mesh.count );
			}
			if ( this._batch ) {
				let count = 0;

				for ( let i = 0; i < this._drawnCount; i++ ) {
					const pool = this._drawn[i]!;

					if ( pool.EntitySlots ) {
						this._batchPools[count++] = pool;
					}
				}
				this._batch.SetPools( this._batchPools, count );
				this._batch.Prepare( this._scene.Camera );
			}
		} );
	}

	/** Draw every pooled mesh in one WebGPU submit. No upload: ignored. */
	public UseBatch( enabled: boolean ): void {
		if ( !enabled || this._batch || !this._upload ) {
			return;
		}
		this._batch = new PipelineBatch(
			this._scene.Scene,
			this._upload,
			this._scene.Arena,
			this._scene.Commands,
			this._scene.Shaded( CsScene.Lit() ),
		);
	}

	public Spawn(
		id: number,
		mesh: MeshDescriptor,
		transform: FlatTransform,
		color?: Tuple3,
		slot = -1,
	): void {
		this.Remove( id );
		if ( slot >= 0 ) {
			const previous = this._idBySlot[slot];

			if ( previous !== undefined ) {
				this.Remove( previous );
			}
			this._slotOf.set( id, slot );
			this._idBySlot[slot] = id;
			if ( mesh.shape !== RendMesh.Light ) {
				this.SeedLogicPose( slot, transform, 0 );
			}
		}
		if ( this._blenderPoses && mesh.shape !== RendMesh.Light ) {
			const drawPose: FlatTransform = [...transform];
			WriteMeshPose( transform, 0, drawPose, 0 );
			transform = drawPose;
		}
		switch ( mesh.shape ) {
			case RendMesh.Triangles:
				if ( this._pooled && this._upload && slot >= 0 ) {
					this.SpawnTriangle(
						id,
						mesh.vertices,
						transform,
						color,
						slot,
					);
					return;
				}
				this._scene.Spawn(
					id,
					{ Kind: "Triangles", Vertices: mesh.vertices },
					transform,
					color ?? DefaultColor,
					"Lambert",
					{ DoubleSided: color !== undefined },
				);
				this.SetEntry( id, { Own: true } );
				return;
			case RendMesh.Gltf:
				this.SpawnModel(
					id,
					`${ mesh.rootUrl }${ mesh.sceneFilename }`,
					transform,
					slot,
				);
				return;
			case RendMesh.Light: {
				const at: Tuple3 = [ transform[0], transform[1], transform[2] ];
				const shared = {
					Color: color ?? [ 1, 1, 1 ] as Tuple3,
					Intensity: mesh.intensity,
					Range: mesh.range,
				};

				this._scene.Lights.Add( id, mesh.kind === "Spot"
					? {
						...shared,
						Kind: "Spot",
						Position: at,
						Direction: [ 0, 0, -1 ],
						Angle: mesh.angle ?? Math.PI / 6,
						Penumbra: mesh.penumbra ?? 0,
					}
					: { ...shared, Kind: "Point", Position: at } );
				this._scene.Lights.SetPose( id, transform );
				this.SetEntry( id, { Light: true } );
				return;
			}
			default: {
				if ( !this._pooled ) {
					this._scene.Spawn(
						id,
						CsrRegistry.Shape( mesh ),
						transform,
						color ?? DefaultColor,
					);
					this.SetEntry( id, { Own: true } );
					return;
				}
				const pool = this.Pool(
					mesh,
					slot >= 0 && this._upload !== null,
				);

				this.SetEntry( id, {
					Pool: pool,
					Slot: pool.Add(
						id,
						transform,
						color ?? DefaultColor,
						slot,
					),
				} );
			}
		}
	}

	public Remove( id: number ): void {
		const entry = this._entries.get( id );

		if ( !entry ) {
			return;
		}
		this._entries.delete( id );
		const slot = this._slotOf.get( id );

		if ( slot !== undefined ) {
			this._slotOf.delete( id );
			this._bySlot[slot] = undefined;
			delete this._idBySlot[slot];
			if ( this._direct[slot] === 1 ) {
				this._direct[slot] = 0;
				this._directCount--;
			}
		}
		if ( "Pool" in entry ) {
			const moved = entry.Pool.Remove( entry.Slot );

			if ( moved !== null ) {
				( this._entries.get( moved ) as {
					Slot: number;
				} ).Slot = entry.Slot;
			}
			entry.Release?.();
		} else if ( "Own" in entry ) {
			this._scene.Remove( id );
		} else if ( "Light" in entry ) {
			this._scene.Lights.Remove( id );
		}
	}

	public SetVisible( id: number, visible: boolean ): void {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			entry.Pool.SetVisible( entry.Slot, visible );
		} else if ( entry && "Light" in entry ) {
			this._scene.Lights.SetVisible( id, visible );
		} else {
			this._scene.SetVisible( id, visible );
		}
	}

	public SetColor( id: number, color: Tuple3 ): void {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			entry.Pool.SetColor( entry.Slot, color );
		} else if ( entry && "Light" in entry ) {
			this._scene.Lights.SetColor( id, color );
		} else {
			this._scene.SetColor( id, color );
		}
	}

	/** What draws an entity, for tests and tools (null: nothing yet). */
	public Describe( id: number ): ( CsInstanceInfo & { Batched: boolean; } )
		| null {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			return {
				...entry.Pool.Describe( entry.Slot ),
				Batched: !entry.Release,
			};
		}
		return null;
	}

	public Clear(): void {
		for ( const [ id, entry ] of this._entries ) {
			if ( "Pool" in entry ) {
				entry.Release?.();
			}
			if ( "Light" in entry ) {
				this._scene.Lights.Remove( id );
			}
		}
		this._scene.Clear();
		for ( const pool of this._pools.values() ) {
			pool.Dispose();
		}
		this._pools.clear();
		this._entries.clear();
		this._bySlot.length = 0;
		this._idBySlot.length = 0;
		this._slotOf.clear();
		this._physicsBindings.Clear();
		this._direct.fill( 0 );
		this._directCount = 0;
	}

	/**
	 * `view` is TRANSFORM_STRIDE-wide float64 groups: [slot, position,
	 * rotation]; read in place, nothing allocated for a pooled entity.
	 */
	public ApplyTransformBatch( view: Float64Array, count: number ): void {
		if ( this._directPhysics ) {
			this.ApplyFallbackBatch( view, count );
			return;
		}
		// Keep diagnostics outside the ordinary per-entity loop, including
		// its pool call: adding fallback work here can prevent hot inlining.
		for ( let entity = 0; entity < count; entity++ ) {
			const base = entity * TRANSFORM_STRIDE;
			const slot = view[base]!;
			const entry = this._bySlot[slot];

			if ( !entry ) {
				continue;
			}
			const id = this._idBySlot[slot]!;

			if ( this._blenderPoses && !( "Light" in entry ) ) {
				WriteMeshPose( view, base + 1, view, base + 1 );
			}

			if ( "Pool" in entry ) {
				entry.Pool.SetPose(
					entry.Slot,
					view[base + 1]!, view[base + 2]!, view[base + 3]!,
					view[base + 4]!, view[base + 5]!, view[base + 6]!,
					view[base + 7]!,
				);
			} else if ( "Light" in entry ) {
				this._scene.Lights.SetPose( id, view, base + 1 );
			} else if ( "Loading" in entry ) {
				for ( let k = 0; k < 7; k++ ) {
					entry.Pose[k] = view[base + 1 + k]!;
				}
			} else {
				this._scene.SetPose( id, view, base + 1 );
			}
		}
	}

	private ApplyFallbackBatch( view: Float64Array, count: number ): void {
		for ( let entity = 0; entity < count; entity++ ) {
			const base = entity * TRANSFORM_STRIDE;
			// Frame slots come from Int32Array. Keep the typed-array key an
			// integer before copying the fallback, rather than a boxed double.
			const slot = view[base]! | 0;

			if ( slot !== view[base] ) {
				continue;
			}
			const entry = this._bySlot[slot];

			if ( !entry ) {
				continue;
			}
			if ( !( "Light" in entry ) ) {
				// Spawn sized the store. Keep this read monomorphic: the cold
				// seed also accepts JS arrays, this path reads only
				// Float64Array.
				const at = slot * 7;

				for ( let k = 0; k < 7; k++ ) {
					this._logicPoses[at + k] = view[base + 1 + k]!;
				}
			}
			if ( this._direct[slot] !== 1 ) {
				// Keep the ordinary pooled frame path in place. Passing seven
				// doubles through another helper can prevent its hot inlining.
				if ( "Pool" in entry && !this._blenderPoses ) {
					entry.Pool.SetPose(
						entry.Slot,
						view[base + 1]!, view[base + 2]!, view[base + 3]!,
						view[base + 4]!, view[base + 5]!, view[base + 6]!,
						view[base + 7]!,
					);
				} else {
					this.SetPose( slot, view, base + 1 );
				}
			}
		}
	}

	private SetPose( slot: number, view: Float64Array, at: number ): void {
		const entry = this._bySlot[slot]!;
		const id = this._idBySlot[slot]!;

		if ( this._blenderPoses && !( "Light" in entry ) ) {
			WriteMeshPose( view, at, this._drawPose, 0 );
			view = this._drawPose;
			at = 0;
		}

		if ( "Pool" in entry ) {
			entry.Pool.SetPose(
				entry.Slot, view[at]!, view[at + 1]!, view[at + 2]!,
				view[at + 3]!, view[at + 4]!, view[at + 5]!, view[at + 6]!,
			);
		} else if ( "Light" in entry ) {
			this._scene.Lights.SetPose( id, view, at );
		} else if ( "Loading" in entry ) {
			for ( let k = 0; k < 7; k++ ) {
				entry.Pose[k] = view[at + k]!;
			}
		} else {
			this._scene.SetPose( id, view, at );
		}
	}

	/** A model at an address: loaded once, then a copy per entity. */
	private SpawnModel(
		id: number,
		url: string,
		transform: FlatTransform,
		slot: number,
	): void {
		const loading = {
			Loading: true as const,
			Pose: [...transform] as FlatTransform,
		};
		const model = this.PrepareModel( url );
		this.SetEntry( id, loading );
		model.then( ( loaded ) => {
			const apply = (): void => {
				// Recheck on execution: Clear/remove may precede this task.
				if ( this._entries.get( id ) !== loading ) {
					return;
				}
				try {
					if ( !this.SpawnStaticModel(
						id,
						loaded,
						loading.Pose,
						slot,
					) ) {
						this._scene.SpawnModel( id, loaded, loading.Pose );
						this.SetEntry( id, { Own: true } );
					}
				} catch ( error ) {
					this.Remove( id );
					Logger.LogError(
						`[CSRender] the model ${ url } could not `
							+ `spawn: ${ String( error ) }`,
					);
					return;
				}
				this.OnGltfLoaded?.( id );
			};

			if ( this.Dispatch ) {
				this.Dispatch( apply );
			} else {
				apply();
			}
		}, ( error: Error ) => {
			Logger.LogError(
				`[CSRender] the model ${ url } did not `
					+ `load: ${ error.message }`,
			);
		} );
	}

	/**
	 * A supported model owns one stable-row draw; no arena or combined batch.
	 */
	private SpawnStaticModel(
		id: number,
		model: CsModel,
		pose: FlatTransform,
		slot: number,
	): boolean {
		if ( !this._pooled || !this._upload || slot < 0 ) {
			return false;
		}
		const draw = CreateStaticModelDraw(
			model, this._scene.Scene, this._scene.StaticBundle,
			this._upload, id, slot, pose, [ 1, 1, 1 ],
		);

		if ( !draw ) {
			return false;
		}
		const pool = draw.Pool;
		const material = pool.Mesh.material as Material;
		const release = (): void => {
			this._modelDraws.delete( pool );
			this._scene.ForgetMaterial( material );
			draw.Dispose();
		};

		try {
			this._scene.Shaded( material );
			this._modelDraws.add( pool );
			this.SetEntry(
				id,
				{ Pool: pool, Slot: draw.Slot, Release: release },
			);
		} catch ( error ) {
			release();
			throw error;
		}
		return true;
	}

	/** One owned triangle draw, addressed by the engine render slot. */
	private SpawnTriangle(
		id: number,
		vertices: number[],
		pose: FlatTransform,
		color: Tuple3 | undefined,
		slot: number,
	): void {
		const geometry = CsScene.Shaped(
			{ Kind: "Triangles", Vertices: vertices },
		);
		const material = this._scene.Shaded( CsScene.Lit() );

		if ( color !== undefined ) {
			material.side = DoubleSide;
		}
		const pool = new CsInstances(
			this._scene.Scene, geometry, material, 1, this._upload,
			this._scene.StaticBundle, true,
		);

		const release = (): void => {
			this._triangles.delete( pool );
			pool.Dispose();
			this._scene.ForgetMaterial( material );
			geometry.dispose();
			material.dispose();
		};

		try {
			const local = pool.Add( id, pose, color ?? DefaultColor, slot );

			this._triangles.add( pool );
			this.SetEntry( id, { Pool: pool, Slot: local, Release: release } );
		} catch ( error ) {
			release();
			this._slotOf.delete( id );
			delete this._idBySlot[slot];
			throw error;
		}
	}

	/** The pool of a primitive's shape and size (made on first use). */
	private Pool( mesh: Primitive, entitySlots: boolean ): CsInstances {
		const key =
			`${ entitySlots ? "entity" : "pool" }:${ JSON.stringify( mesh ) }`;
		let pool = this._pools.get( key );

		if ( !pool ) {
			pool = new CsInstances(
				this._scene.Scene,
				CsScene.Shaped( CsrRegistry.Shape( mesh ) ),
				this._scene.Shaded( CsScene.Lit() ),
				16,
				entitySlots ? this._upload : this._upload?.Pooled ?? null,
				this._scene.StaticBundle,
				entitySlots,
			);
			pool.DrawMesh = this._pools.size;
			pool.Adopt( this._scene.Arena );
			this._pools.set( key, pool );
		}
		return pool;
	}

	/** The CSRender shape of an engine primitive. */
	public static Shape( mesh: Primitive ): CsShape {
		switch ( mesh.shape ) {
			case RendMesh.Box:
				return { Kind: "Box", Size: mesh.size };
			case RendMesh.Sphere:
				return { Kind: "Sphere", Diameter: mesh.diameter };
			case RendMesh.Capsule:
				return {
					Kind: "Capsule",
					Radius: mesh.radius,
					Height: mesh.height,
				};
			default:
				return {
					Kind: "Cylinder",
					Diameter: mesh.diameter,
					Height: mesh.height,
				};
		}
	}
}
