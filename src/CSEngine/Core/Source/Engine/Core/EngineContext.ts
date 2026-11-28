// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSDataStream } from "@cse/datastream";
import type { CSContainer } from "@cse/di";
import type { CSScriptRuntime } from "@cse/scripting";
import type { CSDataAssets } from "../Data/DataAsset";
import type { CSSettingsStorage } from "../Storage/SettingsStorage";
import type { CSSettingsService } from "../Services/SettingsService";
import type { CSCheatsService } from "../Services/CheatsService";
import type { CSAudioService } from "../Services/AudioService";
import type { CSInputService } from "../Services/InputService";
import type { CSPhysicsService } from "../Services/PhysicsService";
import type { CSSdfService } from "../Services/SdfService";
import type { CSRenderService } from "../Services/RenderService";
import type { CSUiService } from "../Services/UiService";
import type { CSSceneManager } from "../Scenes/SceneManager";
import type { CSEntityWorld } from "./EntityWorld";

export interface FTimeInfo {
	/** Seconds of the last rendered frame. */
	Delta: number;
	/** Seconds per physics step (constant). */
	FixedDelta: number;
	/** Seconds since the engine started (advances with rendered frames). */
	Elapsed: number;
	FrameCount: number;
	PhysicsStepCount: number;
	/**
	 * The physics step time frames are drawn at (in steps, fractional): a
	 * step and a half behind the newest, advancing smoothly with the frames
	 * however the steps arrive. Transform.WriteInterpolated takes it.
	 */
	RenderStep: number;
}

/**
 * Everything a script can reach through `this.Engine`. One instance per
 * GameLogic worker; built by CSGameLogicRuntime. This is deliberately a flat bag
 * of services (no globals, no singletons) so tests can assemble their own.
 */
export interface IEngineContext {
	readonly World: CSEntityWorld;
	readonly Physics: CSPhysicsService;
	/** The scene's SDF world: edits made in play, raycasts, distances. */
	readonly Sdf: CSSdfService;
	readonly Render: CSRenderService;
	readonly Input: CSInputService;
	readonly Ui: CSUiService;
	/**
	 * Game settings: the engine's general ones and the current game's own (the
	 * player changes them in the menu).
	 */
	readonly Settings: CSSettingsService;
	/**
	 * The game's cheats: commands of the developer console (`~`) that the game
	 * logic runs; none in a Prod build.
	 */
	readonly Cheats: CSCheatsService;
	/**
	 * Where the project keeps what the player chose (as Unity's PlayerPrefs):
	 * JSON by key, kept between sessions.
	 */
	readonly Storage: CSSettingsStorage;
	/**
	 * The project's data assets (.csedata), loaded at start: typed parameters
	 * editable without a rebuild.
	 */
	readonly Data: CSDataAssets;
	readonly Audio: CSAudioService;
	readonly Scenes: CSSceneManager;
	readonly Time: FTimeInfo;
	/**
	 * The DataStream: tagged messages between components that don't know each
	 * other, in TypeScript and in C# alike (`Publish`, `Subscribe`, `Observe`).
	 */
	readonly Stream: CSDataStream;
	/**
	 * The runtime of the project's C# components (`CSharp( "Class" )` in a
	 * manifest); null when the project has none or they failed to load.
	 */
	readonly Scripts: CSScriptRuntime | null;
	/**
	 * The DI container components are injected from (`@Inject` fields, before
	 * Awake): the current scene's, falling back to the game's root container;
	 * null where nothing installed one (a bare test world).
	 */
	readonly Container: CSContainer | null;
}

/** @deprecated Use IEngineContext. */
export type { IEngineContext as EngineContext };

/** @deprecated Use FTimeInfo. */
export type { FTimeInfo as TimeInfo };
