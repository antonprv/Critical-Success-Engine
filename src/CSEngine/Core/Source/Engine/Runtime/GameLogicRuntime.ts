// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers, DataStream } from "@cse/datastream";
import type { Installer } from "@cse/di";
import { EngineContainers } from "../DI/EngineContainers";
import { PerfSamples } from "../Diagnostics/PerfProbe";
import {
	Hook, type InputSnapshot, type PhaseInfo,
	type ScriptRuntime,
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
import type { UiToGameLogicMessage } from "../../Workers/Protocol/UiProtocol";
import type { EngineContext, TimeInfo } from "../Core/EngineContext";
import { EntityWorld } from "../Core/EntityWorld";
import { SceneManager } from "../Scenes/SceneManager";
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
} from "../Modules/MissingModule";
import { RenderService } from "../Services/RenderService";
import { UiService } from "../Services/UiService";
import { GameFrameLoop } from "./GameFrameLoop";
import { GameFramePause } from "./GameFramePause";
import { StartGameScripts, type ScriptsLoader } from "./GameScripts";
import { GameRenderFrames } from "./GameRenderFrames";
import { GamePhysicsSteps } from "./GamePhysicsSteps";
import { GameStartup } from "./GameStartup";

export type { ScriptsLoader } from "./GameScripts";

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

	private readonly _renderFrames: GameRenderFrames;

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

	private readonly _physicsSteps: GamePhysicsSteps;

	private readonly _startup: GameStartup;

	private readonly _channels: ChannelHub;

	private readonly _frameLoop: GameFrameLoop;

	private readonly _framePause: GameFramePause;

	/** The requested frame stop has passed the physics message queue. */
	public OnFramePauseReady: ( ( token: number ) => void ) | null = null;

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
		this._physicsSteps = new GamePhysicsSteps(
			this._time, this._world, this._physics, this._input,
			() => this._scenes.IsLoading,
			( dt ) => this.RunScripts( Hook.PhysicsUpdate, dt ),
		);
		this._scenes.OnBeginScene = ( manifest ) => {
			this._physicsSteps.Reset();
			this._containers.BeginScene( manifest.installer );
		};

		this._physics.FixedDelta = this._time.FixedDelta;
		this._physics.OnStep = ( step, overlaps, epoch ) => this.OnPhysicsStep(
			step,
			overlaps,
			epoch,
		);
		this._startup = new GameStartup(
			registry, this._ui, this._physics, this._scenes,
			scripts && ( () => StartGameScripts(
				scripts, this.Context, ( runtime ) => {
					this._scripts = runtime;
				},
			) ),
		);
		this._physics.OnReady = () => this._startup.PhysicsReady();
		this._framePause = new GameFramePause(
			!!ports.physics, this._input, this._sdf,
			() => this._frameLoop.ResetClock(),
			( token ) => this.OnFramePauseReady?.( token ),
		);
		this._physics.OnPaused = ( token ) => this._framePause.PhysicsPaused(
			token,
		);
		if ( SdfGameLogicPart && PhysicsPart ) {
			this._physics.OnSdfState = ( step, epoch, state ) => (
				this._sdf.ApplyPhysicsState( step, epoch, state )
			);
		}

		this._renderFrames = new GameRenderFrames(
			this._world, this._render, this._sdf,
		);
		this._frameLoop = new GameFrameLoop(
			this.Context, this.Perf, this._framePause, this._physicsSteps,
			this._renderFrames, ( hook, dt ) => this.RunScripts( hook, dt ),
		);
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
			this._framePause.SetPaused( message.paused );
		}
		else if ( message.type === GameLogicMsg.AwaitPhysicsPause ) {
			this._framePause.AwaitPhysics( message.token );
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

	public HandleInput( event: InputEvent ): void {
		if ( !this._framePause.Paused ) {
			this._input.Handle( event );
		}
	}

	private OnRenderMessage( message: RenderToGameLogicMessage ): void {
		switch ( message.type ) {
			case RenderMsg.Ready:
				this._startup.RenderReady();
				break;
			case RenderMsg.FrameRequest:
				if ( message.physicsBindingBuffers ) {
					this._render.ReturnPhysicsBindingBuffers(
						message.physicsBindingBuffers,
					);
				}
				for ( const buffer of message.buffers ?? [] ) {
					this._renderFrames.ReturnFrameBuffer( buffer );
				}
				this._frameLoop.OnFrameRequest(
					message.frameId, message.physicsEpoch,
				);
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

	public Boot(): Promise<void> {
		return this._startup.Boot( this.StartScene );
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

		this._physicsSteps.Run( step, overlaps, epoch );
		this.Perf.End( "step", begin );
	}

	//#endregion
}
