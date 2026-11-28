// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSTaskCompletionSource } from "@cse/task";
import { CSLogger } from "../../Logging/Logger";
import { WithTimeout } from "../Core/SyncTracker";
import type { CSSceneManager } from "../Scenes/SceneManager";
import type { CSSceneRegistry } from "../Scenes/SceneRegistry";
import type { CSPhysicsService } from "../Services/PhysicsService";
import type { CSUiService } from "../Services/UiService";

/** Coordinates readiness and the initial scene load. */
export class CSGameStartup {
	private bBootStarted = false;

	private bRenderReady = false;

	private _renderReadyResolve: ( () => void ) | null = null;

	private _physicsReadyResolve: ( () => void ) | null = null;

	public constructor(
		private readonly _registry: CSSceneRegistry,
		private readonly _ui: CSUiService,
		private readonly _physics: CSPhysicsService,
		private readonly _scenes: CSSceneManager,
		private readonly _requestWorkers: ( sceneId: string ) => void,
		private readonly _startScripts: ( () => Promise<void> ) | null,
	) {
	}

	public RenderReady(): void {
		this.bRenderReady = true;
		this._renderReadyResolve?.();
	}

	public PhysicsReady(): void {
		this._physicsReadyResolve?.();
	}

	/**
	 * Publishes the scene list and loads the first scene. Gameplay readiness
	 * is deferred until a scene actually needs it.
	 */
	public async Boot( startScene: string | null ): Promise<void> {
		if ( this.bBootStarted ) {
			return;
		}
		this.bBootStarted = true;

		const scenes = this._registry.SceneInfos;
		const first = scenes.find( ( scene ) => scene.id === startScene )
			?? scenes[0];
		this._ui.PublishScenes(
			scenes.map(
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

		this._scenes.PrepareGameplay = ( sceneId ) => (
			this.PrepareGameplayInternal( sceneId )
		);
		await this._scenes.Load( first.id );
	}

	private async PrepareGameplayInternal( sceneId: string ): Promise<void> {
		this._requestWorkers( sceneId );
		this._ui.LoadProgress( sceneId, "Starting renderer…", 0.1 );
		if ( !this.bRenderReady ) {
			const ready = new CSTaskCompletionSource();
			this._renderReadyResolve = () => ready.TrySetResult();
			await ready.Task;
		}

		this._ui.LoadProgress(
			sceneId,
			"Starting physics (loading .NET runtime)…",
			0.25,
		);
		if ( !this._physics.Ready && !this._physics.Failed ) {
			const ready = new CSTaskCompletionSource();
			this._physicsReadyResolve = () => ready.TrySetResult();

			if ( !( await WithTimeout( ready.Task, 30_000 ) ) ) {
				// Non-fatal on purpose: the scene still loads (without a
				// simulation) so rendering/UI can be iterated on.
				CSLogger.LogError(
					"[GameLogicRuntime] physics did not come up within 30 s - "
						+ "continuing without it.",
				);
			}
		}

		if ( this._startScripts ) {
			this._ui.LoadProgress(
				sceneId,
				"Starting C# scripts (loading .NET runtime)…",
				0.4,
			);
			await this._startScripts();
		}

		if ( this._physics.Failed ) {
			this._ui.Toast(
				"Physics failed to load - the scene runs without a simulation "
					+ "(see the log).",
			);
		}
	}
}

/** @deprecated Use CSGameStartup. */
export { CSGameStartup as GameStartup };
