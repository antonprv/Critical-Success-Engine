// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSDataStream } from "@cse/datastream";
import type { CSInstaller } from "@cse/di";
import { EngineContainers } from "../DI/EngineContainers";
import { PerfSamples } from "../Diagnostics/PerfProbe";
import {
	EScriptHook,
	type ScriptRuntime,
} from "@cse/scripting";
import { Part as CSharpPart } from "virtual:cse/part/CSharpGameLogic";
import { CSInputBindings } from "../Input/InputBindings";
import { DataAssets } from "../Data/DataAsset";
import { CSMemoryBackend, CSSettingsStorage } from "../Storage/SettingsStorage";
import { CSSettingsService } from "../Services/SettingsService";
import type { FProjectInput } from "../Input/InputActions";
import { CSChannelHub } from "../Core/Channels";
import { CheatsService } from "../Services/CheatsService";
import { Logger } from "../../Logging/Logger";
import { PhysicsFixedTimestepMs } from "../../Workers/Common/EngineConstants";
import type {
	FInputEvent,
	FMainToGameLogicMessage,
} from "../../Workers/Protocol/GameLogicProtocol";
import type { IEngineContext, FTimeInfo } from "../Core/EngineContext";
import { EntityWorld } from "../Core/EntityWorld";
import { SceneManager } from "../Scenes/SceneManager";
import type { SceneRegistry } from "../Scenes/SceneRegistry";
import { CSMapLoader, type FMapAsset } from "../Scenes/CSMapLoader";
import { CMesh } from "../Components/Mesh";
import { CMaterial } from "../Components/Material";
import type { AudioService } from "../Services/AudioService";
import { InputService } from "../Services/InputService";
import type {
	FOverlapEventData,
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
import { DispatchGameRenderMessage } from "./GameRenderMessages";
import { DispatchMainMessage, DispatchUiMessage } from "./GameLogicMessages";
import { WireGameLogicPorts } from "./GameLogicPortWiring";
import { CSGameFrameLoop } from "./GameFrameLoop";
import { CSGameFramePause } from "./GameFramePause";
import { CreateGameScriptHooks } from "./GameScriptHooks";
import { StartGameScripts, type FScriptsLoader } from "./GameScripts";
import { CSGameRenderFrames } from "./GameRenderFrames";
import { ConnectPhysicsRenderBindings } from "./GamePhysicsRenderBindings";
import { CSGamePhysicsSteps } from "./GamePhysicsSteps";
import { CSGameStartup } from "./GameStartup";

export type { FScriptsLoader } from "./GameScripts";

export interface FGameLogicPorts {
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
export class CSGameLogicRuntime {
	public readonly Context: IEngineContext;

	private readonly _ports: FGameLogicPorts;

	private readonly _time: FTimeInfo;

	private readonly _world: EntityWorld;

	private readonly _renderFrames: CSGameRenderFrames;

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

	private readonly _physicsSteps: CSGamePhysicsSteps;

	private readonly _startup: CSGameStartup;

	private readonly _channels: CSChannelHub;

	private readonly _frameLoop: CSGameFrameLoop;

	private readonly _framePause: CSGameFramePause;

	public OnGameplayWorkersNeeded: ( ( sceneId: string ) => void )
		| null = null;

	/** The requested frame stop has passed the physics message queue. */
	public OnFramePauseReady: ( ( token: number ) => void ) | null = null;

	// The DI containers (the context's Container is the current one).
	private _containers!: EngineContainers;

	// The context's Scripts: set once the C# runtime is up.
	private _scripts: ScriptRuntime | null = null;

	private readonly RunScripts = CreateGameScriptHooks(
		() => this._scripts, () => this._time, () => this._input.Snapshot(),
		() => this.Perf,
	);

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
		ports: FGameLogicPorts,
		registry: SceneRegistry,
		channels: CSChannelHub = new CSChannelHub(),
		input: FProjectInput = { Manifests: {}, Default: "" },
		storage: CSSettingsStorage = new CSSettingsStorage( new CSMemoryBackend() ),
		data: DataAssets = DataAssets.Loaded( {} ),
		scripts: FScriptsLoader | null = null,
		installers: readonly CSInstaller<IEngineContext>[] = [],
		maps: readonly FMapAsset[] = [],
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
		new CSInputBindings( this._input, storage, this._channels );
		this._ui = new UiService( ports.ui );
		for ( const asset of maps ) {
			registry.RegisterMap( asset );
		}
		registry.RegisterMapComponent( "CMesh", CMesh );
		registry.RegisterMapComponent( "CMaterial", CMaterial );
		this._scenes = new SceneManager(
			registry,
			new CSMapLoader(
				maps,
				ports.assetBase ?? globalThis.location?.href ?? "",
			),
		);

		// EngineContext <-> EntityWorld reference each other; build the context
		// first with a late-bound world.
		const context = {
			Physics: this._physics,
			Sdf: this._sdf,
			Render: this._render,
			Input: this._input,
			Ui: this._ui,
			Settings: new CSSettingsService( this._channels, storage ),
			Cheats: new CheatsService( this._channels ),
			Storage: storage,
			Data: data,
			Audio: AudioGameLogicPart && ports.audio
				? new AudioGameLogicPart.Service( ports.audio )
				: MissingModule<AudioService>( "Audio", {} ),
			Scenes: this._scenes,
			Time: this._time,
			Stream: new CSDataStream( {
				OnError: ( error ) => Logger.LogException(
					error,
					"[DataStream] a subscriber failed:",
				),
			} ),
		} as Omit<IEngineContext, "World" | "Scripts" | "Container"> & {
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

		this._world = new EntityWorld( context as IEngineContext );
		if ( PhysicsPart && ports.physics ) {
			ConnectPhysicsRenderBindings(
				this._physics,
				this._world,
				this._render,
			);
		}
		context.World = this._world;
		this.Context = context as IEngineContext;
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
		this._physicsSteps = new CSGamePhysicsSteps(
			this._time, this._world, this._physics, this._input,
			() => this._scenes.IsLoading,
			( dt ) => this.RunScripts( EScriptHook.PhysicsUpdate, dt ),
		);
		this._scenes.OnBeginScene = ( manifest ) => {
			this._physicsSteps.Reset();
			this._containers.BeginScene( manifest.installer );
		};

		this._physics.FixedDelta = this._time.FixedDelta;
		this._physics.OnStep = ( step, overlaps, epoch ) => this.OnPhysicsStepInternal(
			step,
			overlaps,
			epoch,
		);
		this._startup = new CSGameStartup(
			registry, this._ui, this._physics, this._scenes,
			( sceneId ) => this.OnGameplayWorkersNeeded?.( sceneId ),
			scripts && ( () => StartGameScripts(
				scripts, this.Context, ( runtime ) => {
					this._scripts = runtime;
				},
			) ),
		);
		this._physics.OnReady = () => this._startup.PhysicsReady();
		this._framePause = new CSGameFramePause(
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

		this._renderFrames = new CSGameRenderFrames(
			this._world, this._render, this._sdf,
		);
		this._frameLoop = new CSGameFrameLoop(
			this.Context, this.Perf, this._framePause, this._physicsSteps,
			this._renderFrames, ( hook, dt ) => this.RunScripts( hook, dt ),
		);
		this.WirePortsInternal();
	}

	/**
	 * Physics step length in seconds (what the PhysicsWorker was told to use).
	 */
	public SetFixedDelta( seconds: number ): void {
		this._time.FixedDelta = seconds;
		this._physics.FixedDelta = seconds;
	}

	//#region Wiring

	private WirePortsInternal(): void {
		WireGameLogicPorts( this._ports, this._channels, {
			Render: ( message ) => DispatchGameRenderMessage(
				message, this._startup, this._render, this._renderFrames,
				this._frameLoop,
			),
			Physics: ( message ) => this._physics.HandleMessage( message ),
			Ui: ( message ) => DispatchUiMessage(
				message, this._channels, this._scenes, this._input,
			),
		} );
	}

	/** Entry for messages from the main thread (input events). */
	public HandleMainMessage( message: FMainToGameLogicMessage ): void {
		DispatchMainMessage(
			message, ( event ) => this.HandleInput( event ),
			this._framePause, this._scenes,
		);
	}

	public HandleInput( event: FInputEvent ): void {
		if ( !this._framePause.Paused ) {
			this._input.Handle( event );
		}
	}


	//#endregion

	//#region Boot

	public Boot(): Promise<void> {
		return this._startup.Boot( this.StartScene );
	}

	//#endregion

	//#region Physics clock

	private OnPhysicsStepInternal(
		step: number, overlaps: FOverlapEventData[], epoch: number,
	): void {
		const begin = this.Perf.Begin();

		this._physicsSteps.Run( step, overlaps, epoch );
		this.Perf.End( "step", begin );
	}

	//#endregion
}

/** @deprecated Use FGameLogicPorts. */
export type { FGameLogicPorts as GameLogicPorts };

/** @deprecated Use CSGameLogicRuntime. */
export { CSGameLogicRuntime as GameLogicRuntime };
