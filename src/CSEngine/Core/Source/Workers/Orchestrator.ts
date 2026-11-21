// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChannelHub } from "../Engine/Core/Channels";
import type { UiStore } from "../Ui/UiStore";
import type { DevConsoleBridge } from "./OrchestratorUtils/DevConsoleBridge";
import { DomInputBridge } from "./OrchestratorUtils/DomInputBridge";
import { GameWorkers } from "./OrchestratorUtils/GameWorkers";
import { UiBridge } from "./OrchestratorUtils/UiBridge";

/**
 * Composition root of the five workers. Holds no game state: gameplay belongs
 * in GameLogicWorker.
 */
export class Orchestrator {
	private readonly _workers: GameWorkers;

	private readonly _inputBridge: DomInputBridge;

	private readonly _uiBridge: UiBridge;

	public constructor(
		canvas: HTMLCanvasElement,
		devMode: boolean,
		uiStore: UiStore,
		channels?: ChannelHub,
		console = false,
	) {
		this._workers = new GameWorkers( canvas, devMode );
		this._inputBridge = new DomInputBridge( this._workers, canvas );
		this._uiBridge = new UiBridge(
			this._workers,
			canvas,
			uiStore,
			channels,
		);
		// dev, Dev and Test builds: the developer console (`~`), the stat
		// overlays, the profiler - a chunk of its own, not in a Prod build
		// (__CSE_CONSOLE__ is false there: the branch and its import go)
		this.Console = __CSE_CONSOLE__ && console
			? import( "./OrchestratorUtils/DevConsoleBridge" ).then(
				( { DevConsoleBridge } ) => {
					const bridge = new DevConsoleBridge(
						this._workers,
						() => this._inputBridge.ReleaseAll(),
					);

					// the game's cheats come over the engine's channels
					if ( channels ) {
						bridge.LinkCheats( channels );
					}
					return bridge;
				},
			)
			: null;
	}

	/** The developer console's bridge, once its chunk is in (null: none). */
	public readonly Console: Promise<DevConsoleBridge> | null;

	/** Stop frame updates and physics; audio and SDF work are independent. */
	public PauseFrames(): Promise<void> {
		return this._workers.FramePause.Pause();
	}

	public ResumeFrames(): void {
		this._workers.FramePause.Resume();
	}

	/** Call once on page teardown (SPA navigation away, hot-reload, etc). */
	public Dispose(): void {
		this._workers.Dispose();
	}
}
