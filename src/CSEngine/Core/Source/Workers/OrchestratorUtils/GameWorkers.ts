// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Part as AudioPagePart } from "virtual:cse/part/AudioPage";
import { Part as PhysicsPagePart } from "virtual:cse/part/PhysicsPage";
import { DesktopPhysics } from "./DesktopPhysics";
import { CSFramePause } from "./FramePause";
import { CSLogger } from "../../Logging/Logger";
import { Graphics, MapAssets } from "virtual:cse/project";
import { Part as SdfWorkerPart } from "virtual:cse/part/SdfWorker";
import type { CSAudioPlayer } from "../../Audio/AudioPlayer";
import type { FMainToAudioMessage } from "../Protocol/AudioProtocol";
import type {
	FGameLogicToMainMessage,
	FMainToGameLogicMessage,
} from "../Protocol/GameLogicProtocol";
import type { FMainToPhysicsMessage } from "../Protocol/PhysicsProtocol";
import type {
	FAntialiasing, FMainToRenderMessage,
} from "../Protocol/RenderProtocol";
import type { FMainToSdfMessage } from "../Protocol/SdfWorkerProtocol";
import type { FMainToUiMessage } from "../Protocol/UiProtocol";
import {
	DefaultGravity,
	PhysicsFixedTimestepMs,
} from "../Common/EngineConstants";
import {
	EUiMsg,
	ERenderMsg,
	EPhysicsMsg,
	EGameLogicMsg,
	EAudioMsg,
	ESdfMsg,
} from "../Common/CommonEnums";

/**
 * The page's ?aa=: "msaa" or "off"; anything else FXAA, the default (on a weak
 * GPU multisampling costs most in heavy scenes).
 */
export function Antialias( value: string | null ): FAntialiasing {
	return value === "msaa" || value === "off" ? value : "fxaa";
}

/**
 * The six workers and their MessageChannel wiring. The main thread talks to
 * every worker; GameLogic also has a direct port to each of the others: Physics
 * (commands, snapshots), Render (scene diffs, frames), Audio (play-sound), UI
 * (scenes, progress, HUD in; load-scene, capture out) and SDF (the game's SDF
 * edits and questions). The SDF worker has ports of its own to Render and
 * Physics: its chunks go there without passing through GameLogic.
 */
export class CSGameWorkers {
	private _renderWorker: Worker | null = null;

	public get RenderWorker(): Worker | null {
		return this._renderWorker;
	}

	public OnGameplayWorkerStarted: ( ( worker: Worker ) => void ) | undefined;

	private _closeDeferredPorts: ( () => void ) | undefined;

	private _startGameplayWorkers: ( () => void ) | undefined;

	private readonly _gameplayDemand = (
		event: MessageEvent<FGameLogicToMainMessage>,
	): void => {
		if ( event.data?.type === "gameplay-workers-needed" ) {
			this._startGameplayWorkers?.();
		}
	};

	/** The simulation; null in a build without the Physics module. */
	private _physicsWorker: Worker | null = null;

	public get PhysicsWorker(): Worker | null {
		return this._physicsWorker;
	}

	/** The physics is in another process (the desktop's native one). */
	private readonly _physicsRemote: boolean;

	public get PhysicsRemote(): boolean {
		return this._physicsRemote;
	}

	public readonly GameLogicWorker: Worker;

	/** Frame, physics and audio pause coordination. */
	public readonly FramePause: CSFramePause;

	/** The sounds; null in a build without the Audio module. */
	public get AudioWorker(): Worker | null {
		return this._audio?.Worker ?? null;
	}

	private _audio: { Worker: Worker; Player: CSAudioPlayer; } | null = null;

	private bAudioPaused = false;

	/**
	 * Same constraint audio hits (no DOM in workers): this one owns UI *state
	 * and logic*, the main thread only renders it.
	 */
	public readonly UiWorker: Worker;

	/**
	 * The SDF world: its edits, its meshes (in its own mesh workers); null in
	 * a build without the Sdf module.
	 */
	private _sdfWorker: Worker | null = null;

	public get SdfWorker(): Worker | null {
		return this._sdfWorker;
	}

	/**
	 * Owns the real AudioContext that AudioWorker's resolved sounds actually
	 * play through.
	 */
	public get AudioPlayer(): CSAudioPlayer | null {
		return this._audio?.Player ?? null;
	}

	public constructor(
		canvas: HTMLCanvasElement, devMode: boolean,
		deferRenderer = MapAssets.length > 0,
	) {
		if ( !deferRenderer ) {
			this._renderWorker = this.CreateRendererInternal();
		}
		// on the desktop with the native library: physics in its own process
		const desktop = PhysicsPagePart ? DesktopPhysics() : null;

		this._physicsRemote = desktop !== null;
		if ( !deferRenderer ) {
			this._physicsWorker = desktop ?? PhysicsPagePart?.Spawn() ?? null;
		}
		this.GameLogicWorker = new Worker(
			new URL( "../GameLogicWorker.ts", import.meta.url ),
			{ type: "module" },
		);
		if ( !deferRenderer ) {
			this._audio = AudioPagePart?.Spawn() ?? null;
		}

		this.FramePause = new CSFramePause(
			this.GameLogicWorker, () => this.PhysicsWorker,
			( paused ) => {
				this.bAudioPaused = paused;
				this.AudioPlayer?.SetFramePaused( paused );
			},
		);
		this.UiWorker = new Worker(
			new URL( "../UiWorker.ts", import.meta.url ),
			{ type: "module" },
		);

		if ( !deferRenderer ) {
			this._sdfWorker = SdfWorkerPart?.Spawn() ?? null;
		}

		if ( deferRenderer ) {
			this.GameLogicWorker.addEventListener(
				"message",
				this._gameplayDemand,
			);
		}
		this.WireWorkersInternal( canvas, devMode, deferRenderer, desktop );
	}

	private CreateRendererInternal(): Worker {
		// `new URL(..., import.meta.url)` is understood natively by Vite as
		// "bundle this file as its own worker chunk" - no extra config.
		return new Worker(
			new URL( "../RenderWorker.ts", import.meta.url ),
			{ type: "module" },
		);
	}

	/**
	 * One MessageChannel per worker GameLogic talks to: port1 goes to
	 * GameLogic, port2 to the other worker; and the SDF worker's to Render
	 * and Physics (port1 to the SDF worker).
	 */
	private WireWorkersInternal(
		canvas: HTMLCanvasElement, devMode: boolean, deferRenderer: boolean,
		desktop: Worker | null,
	): void {
		const render = new MessageChannel();
		const physics = PhysicsPagePart ? new MessageChannel() : null;
		const physicsSnapshotMode = new URLSearchParams( location.search )
			.get( "physicsSnapshots" );
		// Receive-only bring-up and experimental pose application are separate.
		const physicsRender = PhysicsPagePart
			&& ( physicsSnapshotMode === "1"
				|| physicsSnapshotMode === "apply" )
			? new MessageChannel() : null;
		const audio = AudioPagePart ? new MessageChannel() : null;
		const ui = new MessageChannel();
		// no SDF worker: nobody gets an SDF port
		const sdf = SdfWorkerPart ? new MessageChannel() : null;
		const sdfRender = SdfWorkerPart ? new MessageChannel() : null;
		// (the Sdf module needs Physics: an SDF worker has a physics one)
		const sdfPhysics = SdfWorkerPart ? new MessageChannel() : null;

		const startRenderer = (): void => {
			this.GameLogicWorker.removeEventListener(
				"message",
				this._gameplayDemand,
			);
			this._startGameplayWorkers = undefined;
			this._closeDeferredPorts = undefined;
			const worker = this._renderWorker ??= this.CreateRendererInternal();

			this.InitRenderInternal(
				worker, canvas, devMode, render.port2, sdfRender?.port2,
				physicsRender?.port2, physicsSnapshotMode === "apply",
			);
			this.OnGameplayWorkerStarted?.( worker );
		};

		const startSimulation = (): void => {
			if ( this.PhysicsWorker ) {
				this.InitPhysicsInternal(
					this.PhysicsWorker,
					physics!.port2,
					sdfPhysics?.port2,
					physicsRender?.port1,
				);
			}
			if ( this.SdfWorker ) {
				this.InitSdfInternal(
					this.SdfWorker,
					sdf!.port2,
					sdfRender!.port1,
					sdfPhysics!.port1,
				);
			}
		};

		if ( deferRenderer ) {
			this._startGameplayWorkers = () => {
				startRenderer();
				this._physicsWorker = desktop
					?? PhysicsPagePart?.Spawn()
					?? null;
				this._sdfWorker = SdfWorkerPart?.Spawn() ?? null;
				startSimulation();
				this.FramePause.PhysicsStarted();
				if ( this._physicsWorker && !this._physicsRemote ) {
					this.OnGameplayWorkerStarted?.( this._physicsWorker );
				}
				if ( this._sdfWorker ) {
					this.OnGameplayWorkerStarted?.( this._sdfWorker );
				}
				this._audio = AudioPagePart?.Spawn() ?? null;
				if ( this._audio && audio ) {
					if ( this.bAudioPaused ) {
						this._audio.Player.SetFramePaused( true );
					}
					this.InitAudioInternal( this._audio.Worker, audio.port2 );
					this.OnGameplayWorkerStarted?.( this._audio.Worker );
				}
			};
			this._closeDeferredPorts = () => {
				render.port2.close();
				audio?.port2.close();
				sdfRender?.port2.close();
				physicsRender?.port2.close();
				physicsRender?.port1.close();
				physics?.port2.close();
				sdf?.port2.close();
				sdfRender?.port1.close();
				sdfPhysics?.port1.close();
				sdfPhysics?.port2.close();
			};
		} else {
			startRenderer();
			startSimulation();
		}
		this.InitGameLogicInternal(
			render.port1,
			physics?.port1,
			audio?.port1,
			ui.port1,
			sdf?.port1,
		);
		if ( this.AudioWorker ) {
			this.InitAudioInternal( this.AudioWorker, audio!.port2 );
		}
		this.InitUiInternal( ui.port2 );

	}

	private InitRenderInternal(
		worker: Worker,
		canvas: HTMLCanvasElement,
		devMode: boolean,
		gameLogicPort: MessagePort,
		sdfPort: MessagePort | undefined,
		physicsPort: MessagePort | undefined,
		applyPhysicsPoses: boolean,
	): void {
		CSLogger.ConnectProjectLogWorker( worker );
		const offscreenCanvas = canvas.transferControlToOffscreen();
		const desktop = (
			window as Window & { cseDesktop?: object; }
		).cseDesktop !== undefined;
		const message: FMainToRenderMessage = {
			type: ERenderMsg.Init,
			...physicsPort ? { physicsPort } : {},
			...physicsPort && applyPhysicsPoses
				? { applyPhysicsPoses: true }
				: {},
			canvas: offscreenCanvas,
			gameLogicPort,
			...sdfPort ? { sdfPort } : {},
			devMode,
			width: canvas.clientWidth,
			height: canvas.clientHeight,
			devicePixelRatio: window.devicePixelRatio,
			// ?uncapped: no frame rate limit (the perf harness measures so)
			uncapped: new URLSearchParams( location.search ).has( "uncapped" ),
			// ?shadows=off, ?sdfao=off: the SDF scenes' shadows, occlusion
			shadows: new URLSearchParams( location.search ).get( "shadows" )
				=== null
				? Graphics.Shadows
				: new URLSearchParams( location.search ).get(
					"shadows",
				) !== "off",
			sdfOcclusion: new URLSearchParams( location.search ).get( "sdfao" )
				=== null
				? Graphics.SdfOcclusion
				: new URLSearchParams( location.search ).get(
					"sdfao",
				) !== "off",
			// ?gpu=: browser backend; desktop games require WebGPU.
			gpu: new URLSearchParams( location.search ).get( "gpu" ),
			...( desktop ? { requireWebGpu: true } : {} ),
			// ?gl1ext=none: on WebGL1, no extensions (the fallbacks)
			gl1Bare: new URLSearchParams( location.search ).get( "gl1ext" )
				=== "none",
			// ?aa=msaa / ?aa=off: multisampled edges, or none
			antialias: Antialias(
				new URLSearchParams( location.search ).get( "aa" )
					?? Graphics.Antialias,
			),
		};
		worker.postMessage(
			message,
			[
				offscreenCanvas, gameLogicPort, ...sdfPort ? [ sdfPort ] : [],
				...physicsPort ? [physicsPort] : [],
			],
		);
	}

	private InitPhysicsInternal(
		worker: Worker,
		gameLogicPort: MessagePort,
		sdfPort: MessagePort | undefined,
		renderPort: MessagePort | undefined,
	): void {
		if ( !this._physicsRemote ) {
			CSLogger.ConnectProjectLogWorker( worker );
		}
		const message: FMainToPhysicsMessage = {
			type: EPhysicsMsg.Init,
			...renderPort
				? { renderPort, renderCopiesBuffers: this._physicsRemote }
				: {},
			gameLogicPort,
			...sdfPort ? { sdfPort } : {},
			settings: { gravity: [...DefaultGravity] },
			fixedTimestepMs: PhysicsFixedTimestepMs,
		};
		worker.postMessage(
			message,
			[
				gameLogicPort,
				...sdfPort ? [ sdfPort ] : [],
				...renderPort ? [renderPort] : [],
			],
		);
	}

	private InitGameLogicInternal(
		renderPort: MessagePort,
		physicsPort: MessagePort | undefined,
		audioPort: MessagePort | undefined,
		uiPort: MessagePort,
		sdfPort: MessagePort | undefined,
	): void {
		CSLogger.ConnectProjectLogWorker( this.GameLogicWorker );
		// the game's files (data assets) sit next to the page
		const baseUrl = new URL( ".", document.baseURI ).href;
		const message: FMainToGameLogicMessage = {
			type: EGameLogicMsg.Init,
			renderPort,
			...physicsPort
				? { physicsPort, physicsRemote: this._physicsRemote }
				: {},
			...audioPort ? { audioPort } : {},
			uiPort,
			...sdfPort ? { sdfPort } : {},
			baseUrl,
			// ?scene=<id>: start in that scene (tests, the perf harness)
			startScene: new URLSearchParams( location.search ).get( "scene" ),
		};
		this.GameLogicWorker.postMessage(
			message,
			[
				renderPort,
				...physicsPort ? [ physicsPort ] : [],
				...audioPort ? [ audioPort ] : [],
				uiPort,
				...sdfPort ? [ sdfPort ] : [],
			],
		);
	}

	private InitAudioInternal(
		worker: Worker,
		gameLogicPort: MessagePort,
	): void {
		CSLogger.ConnectProjectLogWorker( worker );
		const message: FMainToAudioMessage = {
			type: EAudioMsg.Init,
			gameLogicPort,
		};
		worker.postMessage( message, [gameLogicPort] );
	}

	private InitUiInternal( gameLogicPort: MessagePort ): void {
		CSLogger.ConnectProjectLogWorker( this.UiWorker );
		const message: FMainToUiMessage = { type: EUiMsg.Init, gameLogicPort };
		this.UiWorker.postMessage( message, [gameLogicPort] );
	}

	private InitSdfInternal(
		worker: Worker,
		gameLogicPort: MessagePort,
		renderPort: MessagePort,
		physicsPort: MessagePort,
	): void {
		CSLogger.ConnectProjectLogWorker( worker );
		const message: FMainToSdfMessage = {
			type: ESdfMsg.Init,
			gameLogicPort,
			renderPort,
			physicsPort,
			physicsRemote: this._physicsRemote,
			baseUrl: new URL( ".", document.baseURI ).href,
		};
		worker.postMessage(
			message,
			[gameLogicPort, renderPort, physicsPort],
		);
	}

	/** Call once on page teardown (SPA navigation away, hot-reload, etc). */
	public Dispose(): void {
		this.FramePause.Dispose();
		this.GameLogicWorker.removeEventListener(
			"message",
			this._gameplayDemand,
		);
		this._startGameplayWorkers = undefined;
		this._closeDeferredPorts?.();
		this._closeDeferredPorts = undefined;
		this.OnGameplayWorkerStarted = undefined;
		this._renderWorker?.terminate();
		this.PhysicsWorker?.terminate();
		this.GameLogicWorker.terminate();
		this.AudioWorker?.terminate();
		this.UiWorker.terminate();
		this.SdfWorker?.terminate();
	}

	public async DrainProjectLogs(): Promise<boolean> {
		const workers = [
			this.GameLogicWorker, this.UiWorker, this.RenderWorker,
			this.AudioWorker, this.SdfWorker,
			this._physicsRemote ? null : this.PhysicsWorker,
		];
		const results = await Promise.all( [
			CSLogger.DrainProjectLog(),
			...workers.filter( worker => worker !== null )
				.map( worker => DrainWorkerLog( worker ) ),
		] );

		return results.every( Boolean );
	}
}

function DrainWorkerLog( worker: Worker ): Promise<boolean> {
	return new Promise( resolve => {
		const { port1, port2 } = new MessageChannel();
		const finish = ( ok: boolean ): void => {
			clearTimeout( timeout );
			port1.close();
			resolve( ok );
		};
		const timeout = setTimeout( () => finish( false ), 2000 );

		port1.onmessage = event => finish( event.data === true );
		port1.onmessageerror = () => finish( false );
		try {
			worker.postMessage(
				{ type: "cse-project-log-drain", port: port2 },
				[port2],
			);
		} catch {
			port2.close();
			finish( false );
		}
	} );
}

/** @deprecated Use CSGameWorkers. */
export { CSGameWorkers as GameWorkers };
