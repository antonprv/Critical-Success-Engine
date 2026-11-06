// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	BackendChoiceOf,
	CsInstances,
	CsModels,
	CsRenderer,
	CsScene,
	type CsInstanceInfo,
	type CsModel,
	type CsRendererOptions,
	type CsShape,
} from "@cse/render";
import { FMath } from "@cse/fastmath";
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
	MainToRenderMessage, UncappedPacing,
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

/**
 * Uncapped: frames the GPU may still be running when the next is drawn. On
 * WebGPU many more: the queue says a frame is done some milliseconds after it
 * is (a scene of nothing: 16 in flight - 3 250 fps, 64 - 4 130, 256 - 4 860).
 * Uncapped is the measuring mode - at the display's rate nothing queues up.
 */
const MaxFramesInFlight = { WebGPU: 256, WebGL2: 4, WebGL1: 4 } as const;
const SmallFrameQueue = { WebGPU: 8, WebGL2: 3, WebGL1: 3 } as const;

/**
 * Uncapped: how long the loop asks the GPU again at once before it sleeps. A
 * sleep is a timer, which on Windows wakes 1-2 ms later - the frames that
 * made the 1 % low (0.3 ms of asking: coin-hunt 1 % low 320, character-test
 * 380; 8 ms: 354, 456, the mean the same).
 */
const GpuSpinMs = 8;

/**
 * Uncapped: the canvas shown at most every this many ms, the frames between
 * drawn into a target (CsRenderer.ShowEveryMs). A canvas shown thousands of
 * times a second stopped the render worker for the compositor: coin-hunt 1 %
 * low 394 -> 556, 0.1 % low 120 -> 158, the mean 4 500 -> 5 800.
 */
const UncappedShowMs = 4;

/**
 * The render worker's scene on CSRender: at the display's rate, or uncapped:
 * only when there is something new, with at most a few frames on the GPU.
 */
export class CsrWorkerScene implements WorkerScene {
	public readonly Perf = new PerfSamples();

	/** The scene: a new entity is drawn plain until its shader is compiled. */
	public readonly Csr: CsScene = new CsScene( {
		Compile: ( mesh ) => this._renderer.Compile( mesh, this.Csr ),
	} );

	private _uncapped = false;

	private _pacing: UncappedPacing = "throughput";

	private _lastTick = Number.NEGATIVE_INFINITY;

	private _cooperativeTimer: ReturnType<typeof setTimeout> | null = null;

	private _dirty = true;

	private _busySince = 0;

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

	public constructor(
		private readonly _renderer: CsRenderer,
		private readonly _canvas: OffscreenCanvas,
		private readonly _frame: ( run: () => void ) => void = ( run ) => {
			self.requestAnimationFrame( run );
		},
	) {
		// the frame's parts as spans within "render" (the profiler nests them)
		_renderer.Timer = this.Perf;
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
			uncappedPacing: this._uncapped ? this._pacing : "display",
			rhiBatching: this._renderer.BatchingActive,
			fifoStages: this._service !== undefined,
			syncPresent: this._uncapped && this._pacing === "fork-sync",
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

	/** r.VSync 0 uses this policy even if the display clock is running now. */
	public RememberPacing( pacing: UncappedPacing ): void {
		this._pacing = pacing;
	}

	/** Configure uncapped scheduling; throughput keeps the original cadence. */
	public Uncap( pacing: UncappedPacing = this._pacing ): void {
		const changed = pacing !== this._pacing;
		const leaveSync = this._pacing === "fork-sync"
			&& pacing !== "fork-sync";

		if ( changed ) {
			this.CancelCooperativeTurn();
			this._lastTick = Number.NEGATIVE_INFINITY;
		}
		if ( leaveSync ) {
			this.DisarmPresent();
		}
		this._pacing = pacing;
		this._renderer.SubmissionBatching = pacing === "pipeline-batch";
		this._rhiWaiting = false;
		this._renderer.OnGpuProgress = pacing === "pipeline-rhi"
			|| pacing === "fork-fifo"
			|| this._service !== undefined
			? this._resumeRhi : null;
		if ( !this._channel ) {
			const channel = new MessageChannel();

			channel.port1.onmessage = () => {
				if ( this._service && !this._uncapped ) {
					return; // a FIFO turn queued before VSync was enabled
				}
				this.Tick();
			};
			this._kick = () => channel.port2.postMessage( null );
			this._channel = channel;
		}
		this._uncapped = true;
		// fork-sync shows every frame. The measuring loop still hides most
		// frames: presenting thousands a second stalls on the compositor.
		this._renderer.ShowEveryMs = pacing === "fork-sync"
			? 0 : UncappedShowMs;
		if ( pacing === "fork-sync" ) {
			this.CancelPresent();
			this._sleeping = false;
			this.ArmPresent();
			return;
		}
		if ( changed && this._before ) {
			this._sleeping = false;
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
			this._renderer.SubmissionBatching = false;
			this._rhiWaiting = false;
			if ( this._service ) {
				this._sleeping = false;
			}
			Trace.SetWaiting( "gpu.backpressure", false );
			this.DisarmPresent();
			this._uncapped = false;
			this._renderer.ShowEveryMs = 0;
			if ( this._before ) {
				// the uncapped loop stops by itself (nothing kicks it again)
				this.RunRenderLoop( this._before );
			}
			return;
		}
		this.Uncap();
		if ( this._before && this._pacing !== "fork-sync" ) {
			this._sleeping = false;
			this._kick();
		}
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

	public Wake(): void {
		Trace.SetWaiting( "render.noState", false );
		this._dirty = true;
		if ( this._uncapped && this._pacing === "fork-sync" ) {
			this.ArmPresent();
			return;
		}
		if ( this._sleeping ) {
			this._sleeping = false;
			this._kick();
		}
	}

	/** What brings a new game state (set by RunRenderLoop). */
	private _before: ( () => boolean | void ) | null = null;

	private _after: ( () => void ) | undefined;

	/** FIFO control/loading work may progress without admitting a draw. */
	private _service: ( () => void ) | undefined;

	private _times = new Float64Array( 2 );

	private _fresh = false;

	public RunRenderLoop(
		beforeRender: () => boolean | void, afterRender?: () => void,
		service?: () => void,
	): void {
		this._before = beforeRender;
		this._after = afterRender ?? this._after;
		this._service = service ?? this._service;
		if ( this._uncapped ) {
			if ( this._pacing === "fork-sync" ) {
				this.ArmPresent();
			} else {
				this._kick();
			}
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

	/** One display slot is already waiting. Another wake must not queue one. */
	private _presentArmed = false;

	/** Bumped when the slot is cancelled, so a stale callback cannot draw. */
	private _presentGen = 0;

	/**
	 * The next display interval. This is the browser's swapchain present:
	 * Vite waits on the previous frame's fence instead of starting another
	 * world tick, and without an RHI thread it flushes the frame it has.
	 */
	private ArmPresent(): void {
		if ( this._presentArmed ) {
			return;
		}
		this._presentArmed = true;
		const generation = this._presentGen;

		this._frame( () => {
			if ( generation !== this._presentGen ) {
				return;
			}
			this._presentArmed = false;
			if ( !this._uncapped ) {
				return;
			}
			if ( this._pacing !== "fork-sync" ) {
				return;
			}
			this.TickForkSync();
		} );
	}

	/** Drop the slot without retiring a callback that a newer slot replaced. */
	private DisarmPresent(): void {
		this._presentArmed = false;
	}

	private CancelPresent(): void {
		this._presentGen++;
		this.DisarmPresent();
	}

	/** One turn of the loop: the new game state, then a frame if it's time. */
	private Tick(): void {
		if ( this._service ) {
			this.TickFifo();
			return;
		}
		if ( this._uncapped && this._pacing === "fork-sync" ) {
			// A message-channel kick is not a present slot and must not spin.
			this.ArmPresent();
			return;
		}
		const yielding = this._pacing === "yield"
			|| this._pacing === "cooperative";

		if ( this._uncapped && yielding ) {
			const now = performance.now();
			const early = now - this._lastTick < 1;

			Trace.SetWaiting( "render.cooperativeTimer", early );
			if ( early ) {
				this.ScheduleCooperativeTurn();
				return;
			}
			this._lastTick = now;
		}
		if ( this._before!() === true ) {
			this._dirty = true;
			this._fresh = true;
		}
		if ( this._minFrameMs > 0 ) {
			const early = this._times[0]! + this._minFrameMs
				- performance.now();

			if ( early > 0 ) {
				// capped: the next display frame looks again
				if ( this._uncapped ) {
					setTimeout( () => this._kick(), early );
				}
				return;
			}
		}
		if ( this._uncapped ) {
			if ( !this._dirty ) {
				Trace.SetWaiting( "render.noState", true );
				this._sleeping = true; // until Wake
				return;
			}
			const limits = this._pacing === "queue"
				|| this._pacing === "cooperative"
				|| this._pacing === "pipeline-rhi"
				? SmallFrameQueue : MaxFramesInFlight;
			const busy = this._renderer.GpuBusy(
				limits[this._renderer.Backend],
			);

			Trace.SetWaiting( "gpu.backpressure", busy );
			if ( busy ) {
				if ( this._pacing === "pipeline-rhi" ) {
					this._rhiWaiting = true;
					this._sleeping = true;
					if ( !this._renderer.GpuEvents ) {
						this.ScheduleCooperativeTurn();
					}
					return;
				}
				this._busySince ||= performance.now();
				// a quick look again at first, then sleeps of a millisecond
				if ( yielding ) {
					this.ScheduleCooperativeTurn();
				} else if ( performance.now() - this._busySince > GpuSpinMs ) {
					setTimeout( () => this._kick(), 1 );
				} else {
					this._kick();
				}
				return;
			}
			this._busySince = 0;
			this._rhiWaiting = false;
		}
		this.Draw();
		if ( this._uncapped ) {
			this._kick();
		}
	}

	/** Admit one immutable packet only after timing and GPU admission. */
	private TickFifo(): void {
		const uncapped = this._uncapped;

		this._service!();
		if ( uncapped !== this._uncapped ) {
			return; // service changed the clock; its new loop admits the packet
		}
		if ( this._minFrameMs > 0 ) {
			const early = this._times[0]! + this._minFrameMs
				- performance.now();

			if ( early > 0 ) {
				if ( this._uncapped ) {
					this.ScheduleCooperativeTurn( early );
				}
				return;
			}
		}
		if ( this._uncapped ) {
			const busy = this._renderer.GpuBusy(
				MaxFramesInFlight[this._renderer.Backend],
			);

			Trace.SetWaiting( "gpu.backpressure", busy );
			if ( busy ) {
				this._rhiWaiting = true;
				this._sleeping = true;
				if ( !this._renderer.GpuEvents ) {
					this.ScheduleCooperativeTurn();
				}
				return;
			}
		}
		this._rhiWaiting = false;
		const fresh = this._before!() === true;

		Trace.SetWaiting( "render.noState", !fresh );
		if ( !fresh ) {
			this._sleeping = this._uncapped;
			return;
		}
		this._sleeping = false;
		this._fresh = true;
		this.Draw();
		if ( this._uncapped ) {
			this._kick();
		}
	}

	/**
	 * One presented frame. The game tick runs only when a GPU slot is free;
	 * waiting for the previous submission does not sample the world again.
	 * Two submissions in flight match the swapchain the fork keeps between
	 * the render thread and the GPU when VSync is off.
	 */
	private TickForkSync(): void {
		if ( !this._before ) {
			this.ArmPresent();
			return;
		}
		if ( this._minFrameMs > 0 ) {
			const early = this._times[0]! + this._minFrameMs
				- performance.now();

			Trace.SetWaiting( "render.cooperativeTimer", early > 0 );
			if ( early > 0 ) {
				this.ArmPresent();
				return;
			}
		}
		const busy = this._renderer.GpuBusy( 2 );

		Trace.SetWaiting( "gpu.backpressure", busy );
		if ( busy ) {
			this._rhiWaiting = true;
			this.ArmPresent();
			return;
		}
		this._rhiWaiting = false;
		const fresh = this._before() === true;

		Trace.SetWaiting( "render.noState", !fresh );
		if ( !fresh ) {
			this.ArmPresent();
			return;
		}
		this._sleeping = false;
		this._fresh = true;
		this.Draw();
		this.ArmPresent();
	}

	/** One outstanding timer; a real yield even for a fractional deadline. */
	private ScheduleCooperativeTurn( delay = 1 ): void {
		if ( this._cooperativeTimer === null ) {
			this._cooperativeTimer = setTimeout( () => {
				this._cooperativeTimer = null;
				this._kick();
			}, delay );
		}
	}

	private CancelCooperativeTurn(): void {
		clearTimeout( this._cooperativeTimer ?? undefined );
		this._cooperativeTimer = null;
		Trace.SetWaiting( "render.cooperativeTimer", false );
	}

	private Draw(): void {
		this._dirty = false;
		const start = this.Perf.Begin();

		if ( this._times[0]! > 0 ) {
			this.Perf.Add( "frame", start - this._times[0]! );
			Trace.Frame( this._times[0]!, start );
		}
		this._times[0] = start;
		this._renderer.Render( this.Csr );
		this._after?.();
		if ( this._pacing === "pipeline-rhi" && Trace.Recording ) {
			Trace.Counter( "rhi.submitted", this._renderer.Frame );
		}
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
	| { Pool: CsInstances; Slot: number; }
	| { Own: true; }
	| { Light: true; }
	| { Loading: true; Pose: FlatTransform; };

const DefaultColor: Tuple3 = [ 0.75, 0.78, 0.82 ];

/** What changed in a pool, to the GPU. */
const FlushPool = ( pool: CsInstances ): void => pool.Flush();

/**
 * The engine's entities in a CsScene:
 * primitives of one shape and size share one pool of instances (one draw
 * call for all), triangle soups and glTF models are entities of their own (a
 * model loaded once per address, then copied; its spawn reported through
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
			frameId, epoch, logicalStep, rawStep,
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

	private readonly _models = new Map<string, Promise<CsModel>>();

	private _loaders: Promise<CsModels> | null = null;

	public constructor(
		private readonly _scene: CsScene,
		private readonly _makeModels: () => Promise<CsModels>,
		/** Pools of instances; without instancing, a mesh per primitive. */
		private readonly _pooled = true,
		private readonly _directPhysics = false,
	) {
		// what changed in the pools goes to the GPU once, before a frame
		// (forEach with a kept callback: no iterator a frame)
		_scene.BeforeRender.push( () => this._pools.forEach( FlushPool ) );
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
		switch ( mesh.shape ) {
			case RendMesh.Triangles:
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
				const pool = this.Pool( mesh );

				this.SetEntry( id, {
					Pool: pool,
					Slot: pool.Add( id, transform, color ?? DefaultColor ),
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
			return { ...entry.Pool.Describe( entry.Slot ), Batched: true };
		}
		return null;
	}

	public Clear(): void {
		for ( const [ id, entry ] of this._entries ) {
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
				if ( "Pool" in entry ) {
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
	): void {
		const loading = {
			Loading: true as const,
			Pose: [...transform] as FlatTransform,
		};
		let model = this._models.get( url );

		if ( !model ) {
			this._loaders ??= this._makeModels();
			model = this._loaders.then( ( loaders ) => loaders.Load( url ) );
			this._models.set( url, model );
		}
		this.SetEntry( id, loading );
		model.then( ( loaded ) => {
			const apply = (): void => {
				// Recheck on execution: Clear/remove may precede this task.
				if ( this._entries.get( id ) !== loading ) {
					return;
				}
				this._scene.SpawnModel( id, loaded, loading.Pose );
				this.SetEntry( id, { Own: true } );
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

	/** The pool of a primitive's shape and size (made on first use). */
	private Pool( mesh: Primitive ): CsInstances {
		const key = JSON.stringify( mesh );
		let pool = this._pools.get( key );

		if ( !pool ) {
			pool = new CsInstances(
				this._scene.Scene,
				CsScene.Shaped( CsrRegistry.Shape( mesh ) ),
				this._scene.Shaded( CsScene.Lit() ),
			);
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
