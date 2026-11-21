// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers, Crossings, DataStream } from "@cse/datastream";
import { PlayerLoop, TaskCompletionSource } from "@cse/task";
import type { Contract, Installer } from "@cse/di";
import { EngineContainers } from "../DI/EngineContainers";
import { PerfSamples } from "../Diagnostics/PerfProbe";
import { Trace } from "../Diagnostics/Trace";
import { FMath } from "@cse/fastmath";
import {
	Hook, ImplementsContract, LogLevel, type InputSnapshot, type PhaseInfo,
	type ScriptBackend, type ScriptHostWorld, type ScriptRuntime,
} from "@cse/scripting";
import { Part as CSharpPart } from "virtual:cse/part/CSharpGameLogic";
import { InputBindings } from "../Input/InputBindings";
import { DataAssets } from "../Data/DataAsset";
import { MemoryBackend, SettingsStorage } from "../Storage/SettingsStorage";
import { SettingsService } from "../Services/SettingsService";
import type { ProjectInput } from "../Input/InputActions";
import { ChannelHub } from "../Core/Channels";
import { CheatsService } from "../Services/CheatsService";
import { Logger } from "../../Logging/Logger";
import {
	GameLogicMsg,
	PhysObjectKind,
	RenderMsg,
	UiMsg,
} from "../../Workers/Common/CommonEnums";
import { PhysicsFixedTimestepMs } from "../../Workers/Common/EngineConstants";
import type {
	InputEvent,
	MainToGameLogicMessage,
} from "../../Workers/Protocol/GameLogicProtocol";
import type {
	PhysicsToGameLogicMessage,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type {
	RenderToGameLogicMessage,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	CAMERA_STRIDE,
	TRANSFORM_STRIDE,
} from "../../Workers/Protocol/TransformProtocol";
import { PoseStride } from "../Core/TransformStore";
import type { UiToGameLogicMessage } from "../../Workers/Protocol/UiProtocol";
import type { EngineContext, TimeInfo } from "../Core/EngineContext";
import { WithTimeout } from "../Core/SyncTracker";
import { EntityWorld } from "../Core/EntityWorld";
import { SceneManager } from "../Scenes/SceneManager";
import { PhysicsStepClock } from "../Core/PhysicsStepClock";
import type { SceneRegistry } from "../Scenes/SceneRegistry";
import type { AudioService } from "../Services/AudioService";
import { InputService } from "../Services/InputService";
import type {
	OverlapEventData,
	PhysicsService,
} from "../Services/PhysicsService";
import { MissingPhysics } from "../Services/MissingPhysics";
import { Part as PhysicsPart } from "virtual:cse/part/PhysicsGameLogic";
import { MissingSdf } from "../Services/MissingSdf";
import type { SdfService } from "../Services/SdfService";
import { Part as SdfGameLogicPart } from "virtual:cse/part/SdfGameLogic";
import { Part as AudioGameLogicPart } from "virtual:cse/part/AudioGameLogic";
import {
	MissingModule,
	MissingModuleMessage,
} from "../Modules/MissingModule";
import { EmptyFrame, RenderService } from "../Services/RenderService";
import { UiService } from "../Services/UiService";
import { BufferPool } from "../../Workers/Common/BufferPool";

/** Boots the .NET runtime of the project's C# scripts (when it has some). */
export type ScriptsLoader = () => Promise<ScriptBackend>;

export interface GameLogicPorts {
	render: MessagePort;
	/** URL of the game page directory for relative assets. */
	assetBase?: string;
	/** The physics worker (a build with the Physics module). */
	physics?: MessagePort;
	/**
	 * The physics runs in another process (the desktop's native physics):
	 * what goes to it is copied, not transferred - Electron's ports between a
	 * page's worker and a utility process don't carry transferred buffers.
	 */
	physicsRemote?: boolean;
	/** The audio worker (a build with the Audio module). */
	audio?: MessagePort;
	ui: MessagePort;
	/** The SDF worker; none: scenes have no SDF world. */
	sdf?: MessagePort;
}

/** Where the SDF worker meshes without a camera: the origin. */
const NoCameraPose = [ 0, 0, 0, 0, 0, 0, 1 ] as const;

/** How far behind the newest physics step frames are drawn (steps). */
const RenderLagSteps = 1.5;

/** Frame buffers kept for reuse: the renderer has two frames out at most. */
const FramePoolSize = 8;

/** The size of a frame buffer with the camera alone. */
const CameraFrameBytes = CAMERA_STRIDE * 8;

/** The least a frame buffer with poses has (smaller ones: the camera's). */
const FrameBytes = 64 * TRANSFORM_STRIDE * 8;

/**
 * Owns the entities and runs their hooks on two clocks: frame requests from the
 * render worker (input, update, UI, answered with interpolated poses) and
 * physics snapshots (sync, overlap callbacks, physics update). Both arrive as
 * messages on one thread, so scripts never run concurrently.
 */
export class GameLogicRuntime {
	public readonly Context: EngineContext;

	private readonly _ports: GameLogicPorts;

	private readonly _time: TimeInfo;

	private readonly _world: EntityWorld;

	private readonly _physics: PhysicsService;

	private readonly _sdf: SdfService;

	private readonly _render: RenderService;

	private readonly _input: InputService;

	/**
	 * The player's input: the project's input manifests, the one in use and its
	 * action map (level 1 and 2).
	 */
	public get Input(): InputService {
		return this._input;
	}

	private readonly _ui: UiService;

	private readonly _scenes: SceneManager;

	private readonly _physicsClock = new PhysicsStepClock();

	private _sdfPhysicsEpoch = 0;

	private readonly _registry: SceneRegistry;

	private readonly _channels: ChannelHub;

	private _renderReady = false;

	private _renderReadyResolve: ( () => void ) | null = null;

	private _physicsReadyResolve: ( () => void ) | null = null;

	private _lastFrameMs: number | null = null;

	private _frameUpdatesPaused = false;

	private _awaitPhysicsPause: number | null = null;

	private _lastPhysicsPause: number | null = null;

	/** The requested frame stop has passed the physics message queue. */
	public OnFramePauseReady: ( ( token: number ) => void ) | null = null;

	private _bootStarted = false;

	private readonly _loadScripts: ScriptsLoader | null;

	// The DI containers (the context's Container is the current one).
	private _containers!: EngineContainers;

	// The context's Scripts: set once the C# runtime is up.
	private _scripts: ScriptRuntime | null = null;

	/**
	 * The scene to start in (the page's `?scene=` - tests and the perf harness
	 * open a scene directly); null or unknown: the first.
	 */
	public StartScene: string | null = null;

	/**
	 * For the perf harness: "logic" (ms of a frame's work here), "step" (of a
	 * physics step's), "csharp" (of each call into the C# scripts).
	 */
	public readonly Perf = new PerfSamples();

	public constructor(
		ports: GameLogicPorts,
		registry: SceneRegistry,
		channels: ChannelHub = new ChannelHub(),
		input: ProjectInput = { Manifests: {}, Default: "" },
		storage: SettingsStorage = new SettingsStorage( new MemoryBackend() ),
		data: DataAssets = DataAssets.Loaded( {} ),
		scripts: ScriptsLoader | null = null,
		installers: readonly Installer<EngineContext>[] = [],
	) {
		this._ports = ports;
		this._loadScripts = scripts;
		this._registry = registry;
		this._channels = channels;

		this._time = {
			Delta: 0,
			FixedDelta: PhysicsFixedTimestepMs / 1000,
			Elapsed: 0,
			FrameCount: 0,
			PhysicsStepCount: 0,
			RenderStep: 0,
		};
		this._physics = PhysicsPart && ports.physics
			? new PhysicsPart.Service( ports.physics, ports.physicsRemote )
			: MissingPhysics();
		this._sdf = SdfGameLogicPart
			? new SdfGameLogicPart.Service( ports.sdf ?? null )
			: MissingSdf();
		this._render = new RenderService( ports.render, ports.assetBase );
		this._input = new InputService();
		// the project's actions and bindings (the engine has none of its own)
		this._input.System.Install( input );
		// and the player's rebinding, kept between sessions
		this._input.System.Load( storage.Get( "Input", {} ) as never );
		// the controls screen rebinds them over the "input" channel
		new InputBindings( this._input, storage, this._channels );
		this._ui = new UiService( ports.ui );
		this._scenes = new SceneManager( registry );

		// EngineContext <-> EntityWorld reference each other; build the context
		// first with a late-bound world.
		const context = {
			Physics: this._physics,
			Sdf: this._sdf,
			Render: this._render,
			Input: this._input,
			Ui: this._ui,
			Settings: new SettingsService( this._channels, storage ),
			Cheats: new CheatsService( this._channels ),
			Storage: storage,
			Data: data,
			Audio: AudioGameLogicPart && ports.audio
				? new AudioGameLogicPart.Service( ports.audio )
				: MissingModule<AudioService>( "Audio", {} ),
			Scenes: this._scenes,
			Time: this._time,
			Stream: new DataStream( {
				OnError: ( error ) => Logger.LogException(
					error,
					"[DataStream] a subscriber failed:",
				),
			} ),
		} as Omit<EngineContext, "World" | "Scripts" | "Container"> & {
			World?: EntityWorld;
		};
		Object.defineProperty( context, "Scripts", {
			enumerable: true,
			get: () => this._scripts,
		} );
		// The DI containers: the root once the context is whole (below), a
		// scene's child as each scene loads.
		Object.defineProperty( context, "Container", {
			enumerable: true,
			get: () => this._containers.Current,
		} );

		this._world = new EntityWorld( context as EngineContext );
		if ( PhysicsPart && ports.physics ) {
			this._physics.OnRenderBinding = ( id, binding, active ) => {
				this._render.QueuePhysicsBinding(
					id, binding, active && !this._physics.Failed
						&& this._world.Poses.Interpolated[binding.Slot] === 1,
				);
			};
			this._world.Poses.OnInterpolationChanged = ( slot ) => {
				this._physics.NotifyRenderInterpolation( slot );
			};
		}
		context.World = this._world;
		this.Context = context as EngineContext;
		this._scenes.Attach( this.Context );
		// the engine modules' installers: those of the build's modules
		const modules = [
			PhysicsPart?.Installer,
			SdfGameLogicPart?.Installer,
			AudioGameLogicPart?.Installer,
			CSharpPart?.Installer,
		].flatMap( ( Module ) => ( Module ? [ new Module() ] : [] ) );

		this._containers = new EngineContainers(
			this.Context,
			installers,
			modules,
		);
		this._scenes.OnBeginScene = ( manifest ) => {
			this._physicsClock.Reset();
			this._sdfPhysicsEpoch = 0;
			this._containers.BeginScene( manifest.installer );
		};

		this._physics.FixedDelta = this._time.FixedDelta;
		this._physics.OnStep = ( step, overlaps, epoch ) => this.OnPhysicsStep(
			step,
			overlaps,
			epoch,
		);
		this._physics.OnReady = () => this._physicsReadyResolve?.();
		this._physics.OnPaused = ( token ) => {
			this._lastPhysicsPause = token;
			this.TryFinishPause();
		};
		if ( SdfGameLogicPart && PhysicsPart ) {
			this._physics.OnSdfState = ( step, epoch, state ) => (
				this._sdf.ApplyPhysicsState( step, epoch, state )
			);
		}

		this.WirePorts();
	}

	/**
	 * Physics step length in seconds (what the PhysicsWorker was told to use).
	 */
	public SetFixedDelta( seconds: number ): void {
		this._time.FixedDelta = seconds;
		this._physics.FixedDelta = seconds;
	}

	//#region Wiring

	private WirePorts(): void {
		this._ports.render.onmessage = (
			e: MessageEvent<RenderToGameLogicMessage>,
		) => this.OnRenderMessage( e.data );
		if ( this._ports.physics ) {
			this._ports.physics.onmessage = (
				e: MessageEvent<PhysicsToGameLogicMessage>,
			) => this._physics.HandleMessage( e.data );
		}
		this._ports.ui.onmessage = (
			e: MessageEvent<UiToGameLogicMessage>,
		) => this.OnUiMessage( e.data );
		this._channels.ConnectBatched(
			( batch ) => this._ports.ui.postMessage(
				{ type: UiMsg.Channel, batch },
				BatchBuffers( batch ),
			),
		);
	}

	/** Entry for messages from the main thread (input events). */
	public HandleMainMessage( message: MainToGameLogicMessage ): void {
		if ( message.type === GameLogicMsg.Input ) {
			this.HandleInput( message.event );
		}
		else if ( message.type === GameLogicMsg.SetFrameUpdatesPaused ) {
			this._awaitPhysicsPause = null;
			this._lastPhysicsPause = null;
			this.SetFramePaused( message.paused );
		}
		else if ( message.type === GameLogicMsg.AwaitPhysicsPause ) {
			this._awaitPhysicsPause = message.token;
			this.TryFinishPause();
		}
		else if ( message.type === GameLogicMsg.CaptureAuthoredPoses ) {
			try {
				const snapshot = this._scenes.CaptureAuthoredPoses();

				message.reply.postMessage( snapshot );
			} finally {
				message.reply.close();
			}
		}
	}

	private TryFinishPause(): void {
		const token = this._awaitPhysicsPause;

		if ( token === null || ( this._ports.physics
			&& this._lastPhysicsPause !== token ) ) {
			return;
		}
		this._awaitPhysicsPause = null;
		this._lastPhysicsPause = null;
		this.SetFramePaused( true, {
			Token: token, Ready: () => this.OnFramePauseReady?.( token ),
		} );
	}

	private SetFramePaused(
		paused: boolean,
		request?: { Token: number; Ready: () => void; },
	): void {
		if ( this._frameUpdatesPaused === paused && !request ) {
			return;
		}
		if ( this._frameUpdatesPaused !== paused ) {
			this._frameUpdatesPaused = paused;
			this._input.SetFramePaused( paused );
			this._lastFrameMs = null;
		}
		this._sdf.SetFramePaused( paused, request );
	}

	public HandleInput( event: InputEvent ): void {
		if ( !this._frameUpdatesPaused ) {
			this._input.Handle( event );
		}
	}

	private OnRenderMessage( message: RenderToGameLogicMessage ): void {
		switch ( message.type ) {
			case RenderMsg.Ready:
				this._renderReady = true;
				this._renderReadyResolve?.();
				break;
			case RenderMsg.FrameRequest:
				if ( message.physicsBindingBuffers ) {
					this._render.ReturnPhysicsBindingBuffers(
						message.physicsBindingBuffers,
					);
				}
				for ( const buffer of message.buffers ?? [] ) {
					this.ReturnFrameBuffer( buffer );
				}
				this.OnFrameRequest( message.frameId, message.physicsEpoch );
				break;
			case RenderMsg.SyncAck:
				this._render.AcknowledgeSync( message.token );
				break;
			case RenderMsg.AssetLoaded:
				break;
		}
	}

	private OnUiMessage( message: UiToGameLogicMessage ): void {
		switch ( message.type ) {
			case UiMsg.Channel:
				this._channels.Receive( message.batch );
				break;
			case UiMsg.LoadScene:
				void this._scenes.Load( message.sceneId );
				break;
			case UiMsg.SetCapture:
				this._input.CapturePlayerInput = message.enabled;
				break;
		}
	}

	//#endregion

	//#region Boot

	/**
	 * Publishes the scene list, waits for the renderer and physics, then loads
	 * the first scene.
	 */
	public async Boot(): Promise<void> {
		if ( this._bootStarted ) {
			return;
		}
		this._bootStarted = true;

		const first = ( this.StartScene
			? this._registry.Get( this.StartScene )
			: undefined ) ?? this._registry.First;
		this._ui.PublishScenes(
			this._registry.All.map(
				( s ) => ( {
					id: s.id,
					name: s.name,
					description: s.description,
				} ),
			),
		);
		if ( !first ) {
			this._ui.LoadFailed( "", "No scenes are registered." );
			return;
		}

		this._ui.LoadProgress( first.id, "Starting renderer…", 0.1 );
		if ( !this._renderReady ) {
			const ready = new TaskCompletionSource();
			this._renderReadyResolve = () => ready.TrySetResult();
			await ready.Task;
		}

		this._ui.LoadProgress(
			first.id,
			"Starting physics (loading .NET runtime)…",
			0.25,
		);
		if ( !this._physics.Ready && !this._physics.Failed ) {
			const ready = new TaskCompletionSource();
			this._physicsReadyResolve = () => ready.TrySetResult();

			if ( !( await WithTimeout( ready.Task, 30_000 ) ) ) {
				// Non-fatal on purpose: the scene still loads (without a
				// simulation) so rendering/UI can be iterated on.
				Logger.LogError(
					"[GameLogicRuntime] physics did not come up within 30 s - "
						+ "continuing without it.",
				);
			}
		}

		if ( this._loadScripts ) {
			this._ui.LoadProgress(
				first.id,
				"Starting C# scripts (loading .NET runtime)…",
				0.4,
			);
			await this.StartScripts( this._loadScripts );
		}

		await this._scenes.Load( first.id );

		if ( this._physics.Failed ) {
			this._ui.Toast(
				"Physics failed to load - the scene runs without a simulation "
					+ "(see the log).",
			);
		}
	}

	/**
	 * Boots the project's C# scripts. Non-fatal: without them the C#
	 * components report themselves and the rest of the game runs.
	 */
	private async StartScripts( load: ScriptsLoader ): Promise<void> {
		try {
			if ( !CSharpPart ) {
				throw new Error( MissingModuleMessage(
					"CSharpScripting",
					"Running C# components",
				) );
			}
			const backend = await load();

			this._scripts = new CSharpPart.Runtime(
				backend,
				this.Context.Stream,
				this.ScriptWorld( backend.CoordinateVersion ?? 1 ),
			);
			this._scripts.Bridge.Resolver = ( contract, entity ) => this
				.ImplementationFor( contract, entity );
			Logger.LogInfo(
				`[GameLogicRuntime] C# components: ${
					this._scripts.Names.filter( ( n ) => !n.includes( "." ) )
						.join( ", " ) || "none"
				}`,
			);
		} catch ( error ) {
			Logger.LogException(
				error,
				"[GameLogicRuntime] the C# scripts failed to load:",
			);
			this._ui.Toast(
				"C# scripts failed to load - their components don't run "
					+ "(see the log).",
			);
		}
	}

	/**
	 * What answers C#'s call of a contract: a component of the entity marked
	 * @Implements( contract ), else the current container's binding.
	 */
	private ImplementationFor(
		contract: Contract<unknown>,
		entity: number,
	): object | null {
		for ( const component of this._world.Get( entity )?.Components ?? [] ) {
			if ( ImplementsContract( component, contract ) ) {
				return component;
			}
		}
		return this._containers.Current.TryResolve( contract ) as object | null;
	}

	/** What the C# components reach of this world. */
	private ScriptWorld( version: 1 | 2 ): ScriptHostWorld {
		const world = this._world;
		const ui = this._ui;
		const basis = version === 2 ? "Transform" : "LegacyTransform";

		return {
			ReadTransform: ( id, out, offset ) => {
				const entity = world.Get( id );

				if ( !entity || entity.IsDestroyed ) {
					return false;
				}
				const { Position: p, Rotation: q } = entity[basis];
				out[offset] = p.X;
				out[offset + 1] = p.Y;
				out[offset + 2] = p.Z;
				out[offset + 3] = q.X;
				out[offset + 4] = q.Y;
				out[offset + 5] = q.Z;
				out[offset + 6] = q.W;
				return true;
			},
			WriteTransform: ( id, pose, offset ) => {
				const transform = world.Get( id )?.[basis];

				if ( !transform ) {
					return;
				}
				transform.Position.X = pose[offset]!;
				transform.Position.Y = pose[offset + 1]!;
				transform.Position.Z = pose[offset + 2]!;
				transform.Rotation.X = pose[offset + 3]!;
				transform.Rotation.Y = pose[offset + 4]!;
				transform.Rotation.Z = pose[offset + 5]!;
				transform.Rotation.W = pose[offset + 6]!;
			},
			DestroyEntity: ( id ) => world.Get( id )?.Destroy(),
			Toast: ( text ) => ui.Toast( text ),
			SetHud: ( key, text ) => ui.SetHud( key, text ),
			Log: ( level, text ) => {
				const message = `[C#] ${ text }`;

				if ( level === LogLevel.Error ) {
					Logger.LogError( message );
				}
				else if ( level === LogLevel.Warning ) {
					Logger.LogWarning( message );
				}
				else {
					Logger.LogInfo( message );
				}
			},
			ComponentFailed: ( component, message ) => Logger.LogError(
				`[C#] ${ component }: ${ message }`,
			),
		};
	}

	/** Runs a hook on the C# components, after the TypeScript ones. */
	private RunScripts( hook: Hook, dt: number ): void {
		if ( !this._scripts ) {
			return;
		}
		const begin = this.Perf.Begin();
		// one object for every phase of every frame; the input is taken only
		// if there are C# components to give it to
		const phase = this._phase;

		phase.Elapsed = this._time.Elapsed;
		phase.FrameCount = this._time.FrameCount;
		phase.PhysicsStepCount = this._time.PhysicsStepCount;
		phase.Input = hook === Hook.InputUpdate ? this._takeInput : undefined;
		this._scripts.RunHook( hook, dt, phase );
		this.Perf.End( "csharp", begin );
	}

	/** RunScripts' phase, reused. */
	private readonly _phase: PhaseInfo = {
		Elapsed: 0, FrameCount: 0, PhysicsStepCount: 0,
	};

	private readonly _takeInput = (): InputSnapshot => this._input.Snapshot();

	//#endregion

	//#region Physics clock

	private OnPhysicsStep(
		step: number, overlaps: OverlapEventData[], epoch: number,
	): void {
		const begin = this.Perf.Begin();

		this.RunPhysicsStep( step, overlaps, epoch );
		this.Perf.End( "step", begin );
	}

	private RunPhysicsStep(
		step: number,
		overlaps: OverlapEventData[],
		epoch: number,
	): void {
		if ( this._scenes.IsLoading ) {
			return;
		}

		this._time.PhysicsStepCount++;
		this._sdfPhysicsEpoch = epoch;
		this._physicsClock.Observe( epoch, step, this._time.PhysicsStepCount );
		const dt = this._time.FixedDelta;

		this._world.FlushLifecycle();
		this._world.RunPhysicsSync();
		this._physics.ConfirmRenderStep( this._time.PhysicsStepCount );

		for ( const event of overlaps ) {
			this.DispatchOverlap( event );
		}

		this._world.FlushLifecycle();
		this._world.RunPhysicsUpdate( dt );
		this.RunScripts( Hook.PhysicsUpdate, dt );
		this._input.EndPhysicsStep();

		this._world.FlushDestroyed();
		this._physics.Flush();
	}

	private DispatchOverlap( event: OverlapEventData ): void {
		const a = this._world.Get( event.entityA );
		const b = this._world.Get( event.entityB );

		if ( !a || !b || a === b ) {
			return;
		}

		const isTrigger = this._physics.GetKind(
			a.Id,
		) === PhysObjectKind.Trigger
			|| this._physics.GetKind( b.Id ) === PhysObjectKind.Trigger;
		this._world.DispatchOverlap( a, b, event.entered, isTrigger );
	}

	//#endregion

	//#region Render clock

	private OnFrameRequest( frameId: number, physicsEpoch?: number ): void {
		const begin = this.Perf.Begin();

		if ( Trace.Recording ) {
			Trace.Counter( "frame.logic", frameId, begin );
			Trace.Counter(
				"frame.loading", this._scenes.IsLoading ? 1 : 0, begin,
			);
		}

		try {
			this.RunFrame( frameId, physicsEpoch );
		} catch ( error ) {
			// Every request MUST be answered: the render worker stops asking
			// once two are outstanding, so a single exception here would
			// otherwise freeze the picture for good. Scripts are already
			// guarded individually (EntityWorld.Run); this catches engine-level
			// failures (e.g. a camera that throws in GetPose).
			Logger.LogException( error, "[GameLogicRuntime] frame failed:" );
			this._render.PostFrame( frameId, 0, EmptyFrame, null );
		}
		this.Perf.End( "logic", begin );
	}

	private RunFrame( frameId: number, physicsEpoch?: number ): void {
		const now = performance.now();

		if ( this._scenes.IsLoading ) {
			// The world is being rebuilt: keep the render worker's request
			// accounting balanced with an empty frame. The SDF worker meshes
			// the new scene's start meanwhile (the scene waits for it).
			this._sdf.TickLoading();
			this._render.PostFrame(
				frameId, 0, EmptyFrame, null, null, 0,
				undefined, undefined, true,
			);
			this._lastFrameMs = now;
			return;
		}

		if ( this._frameUpdatesPaused ) {
			this._time.Delta = 0;
			this._lastFrameMs = now;
			this.PostFrame( frameId, physicsEpoch );
			this._input.EndFrame();
			return;
		}

		const dt = this._lastFrameMs === null
			? 0
			: FMath.Min( 0.1, ( now - this._lastFrameMs ) / 1000 );
		this._lastFrameMs = now;

		this._time.Delta = dt;
		this._time.Elapsed += dt;
		this._time.FrameCount++;
		// frame waits (Task.NextFrame, Task.Delay in game time) complete here
		PlayerLoop.Default.Tick( dt );
		this._time.RenderStep = this.RenderStepAt( dt );

		this._world.FlushLifecycle();
		this._world.RunInputUpdate( this._input, dt );
		this.RunScripts( Hook.InputUpdate, dt );
		this._world.RunUpdate( dt );
		this.RunScripts( Hook.Update, dt );
		this._world.RunUiUpdate( this._ui, dt );
		this.RunScripts( Hook.UIUpdate, dt );
		this.Context.Stream.Flush();
		this._world.FlushDestroyed();

		this._ui.Flush( now );
		this._physics.Flush();

		this.PostFrame( frameId, physicsEpoch );
		this._input.EndFrame();
		this.CountCrossings();
	}

	/**
	 * What crossed the thread's boundaries since the last frame (C# calls
	 * and hook runs, stream batches): samples for the perf stand.
	 */
	private CountCrossings(): void {
		this.Perf.Add( "crossings", Crossings.Count - this._crossed[0]! );
		this.Perf.Add( "crossingBytes", Crossings.Bytes - this._crossed[1]! );
		this._crossed[0] = Crossings.Count;
		this._crossed[1] = Crossings.Bytes;
	}

	/** The crossings' count and bytes at the last frame. */
	private readonly _crossed = new Float64Array( 2 );

	/**
	 * The step time to draw at: a step and a half behind the newest step
	 * (frames between two steps have both; a step late or two at once - the
	 * physics worker catches up in bursts - don't show). It only goes
	 * forward: faster while behind that lag, slower while ahead (a physics
	 * that can't keep up), at once only when far behind (a stall, the first
	 * frames).
	 */
	private RenderStepAt( dt: number ): number {
		const latest = this._time.PhysicsStepCount;
		const at = this._time.RenderStep;
		const behind = latest - RenderLagSteps - at;

		if ( behind > 8 ) {
			return latest - RenderLagSteps;
		}

		const rate = FMath.Clamp( 1 + behind * 0.5, 0.1, 3 );

		return FMath.Min( at + dt / this._time.FixedDelta * rate, latest );
	}

	/**
	 * The frame for the renderer: the poses that changed since the last one
	 * (an entity standing still costs nothing here or there) and the camera.
	 */
	private PostFrame( frameId: number, physicsEpoch?: number ): void {
		const world = this._world;
		const renderCount = world.RenderCount;
		const at = this._time.RenderStep;
		const rawAt = physicsEpoch === undefined
			? null : this._physicsClock.ToRaw( physicsEpoch, at );
		const sdfAt = this._physicsClock.ToRaw( this._sdfPhysicsEpoch, at );
		const pose = this._pose;
		// room for every renderable and the camera: a buffer the renderer gave
		// back, else a new one (none is made once the pool has them)
		let buffer = this._framePool.Take(
			( renderCount * TRANSFORM_STRIDE + CAMERA_STRIDE ) * 8,
		);
		const frame = new Float64Array( buffer );
		const { Poses: poses, Sent: sent, Interpolated: interpolated,
			History: histories, HistorySlots: historySlots }
			= world.Poses;
		const slots = world.RenderSlots;
		let count = 0;

		// the renderables in a row, their poses in the store's dense arrays:
		// physics poses are interpolated by numeric history slot too
		for ( let i = 0; i < renderCount; i++ ) {
			const slot = slots[i]!;
			const a = slot * PoseStride;
			let source: Float64Array = poses;
			let s = a;

			if ( interpolated[slot] === 1 ) {
				histories.WriteInterpolated( historySlots[slot]!, at, pose, 0 );
				// A kinematic spinner: the mesh turns with the script, not
				// with the pose recorded for the physics step.
				if ( world.Poses.ScriptRotation[slot] === 1 ) {
					pose[3] = poses[a + 3]!;
					pose[4] = poses[a + 4]!;
					pose[5] = poses[a + 5]!;
					pose[6] = poses[a + 6]!;
				}
				source = pose;
				s = 0;
			}
			if ( sent[a] === source[s] && sent[a + 1] === source[s + 1]
				&& sent[a + 2] === source[s + 2]
				&& sent[a + 3] === source[s + 3]
				&& sent[a + 4] === source[s + 4]
				&& sent[a + 5] === source[s + 5]
				&& sent[a + 6] === source[s + 6] ) {
				continue;
			}
			const base = count * TRANSFORM_STRIDE;

			// named by its slot: the renderer finds it by index
			frame[base] = slot;
			for ( let k = 0; k < PoseStride; k++ ) {
				const value = source[s + k]!;
				sent[a + k] = value;
				frame[base + 1 + k] = value;
			}
			count++;
		}

		const camera = this._render.MainCamera?.GetPose( at ) ?? null;

		// Request camera-driven SDF meshing only while the game advances.
		if ( !this._frameUpdatesPaused ) {
			this._sdf.Tick(
				camera?.transform ?? NoCameraPose, camera?.basis ?? "legacy",
			);
		}
		// nothing moved: the camera alone, in a small buffer (the large one
		// stays for a frame that moves things)
		if ( count === 0 ) {
			this._framePool.Return( buffer );
			buffer = this._cameraPool.Take( CAMERA_STRIDE * 8 );
		}
		this._render.PostFrame(
			frameId,
			count,
			buffer,
			camera,
			this._sdf.TakeDynamic( this._sdfPhysicsEpoch, sdfAt ),
			at,
			rawAt === null ? undefined : physicsEpoch,
			rawAt ?? undefined,
			false,
			"blender",
		);
	}

	/** PostFrame's scratch: one pose. */
	private readonly _pose = new Float64Array( 7 );

	/**
	 * A frame buffer back: the camera-only ones to their own pool (a large
	 * one never goes out for a camera alone, and a frame that moves things
	 * never waits for a large one to come back).
	 */
	private ReturnFrameBuffer( buffer: ArrayBuffer ): void {
		( buffer.byteLength < FrameBytes
			? this._cameraPool
			: this._framePool ).Return( buffer );
	}

	/** Buffers of the frames where nothing moved: the camera alone. */
	private readonly _cameraPool = new BufferPool(
		FramePoolSize,
		CameraFrameBytes,
	);

	/** Frame buffers the renderer gave back (a few, the larger ones). */
	private readonly _framePool = new BufferPool( FramePoolSize, FrameBytes );

	//#endregion
}
