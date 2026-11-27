// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FStreamBatch } from "@cse/datastream";
import type { FCursorMode } from "../../Engine/Core/EntityManifest";
import { EMenuMode, type EUiMsg } from "../Common/CommonEnums";
/**
 * Vue needs a DOM, so the UI is split like audio: UiWorker owns the state and
 * logic (UiController), the main thread only renders that state and forwards
 * DOM events. GameLogic talks to UiWorker only.
 */

export interface FSceneInfo {
	id: string;
	name: string;
	description: string;
}

export interface FUiLoadingState {
	visible: boolean;
	label: string;
	fraction: number;
}

export interface FUiMenuState {
	visible: boolean;
	mode: EMenuMode;
	scenes: FSceneInfo[];
	currentSceneId: string | null;
}

/** A labelled progress bar on the HUD (health, stamina...). `value` is 0..1. */
export interface FUiBar {
	id: string;
	label: string;
	value: number;
}

export interface FUiHudState {
	visible: boolean;
	lines: string[];
	bars: FUiBar[];
}

export interface FUiState {
	loading: FUiLoadingState;
	menu: FUiMenuState;
	hud: FUiHudState;
	/**
	 * The current scene's cursor: "free" scenes don't take the mouse (Resume
	 * doesn't ask for it, Esc pauses).
	 */
	cursor: FCursorMode;
	/**
	 * The page only: a plugin draws the menu and the loading screen (UI
	 * documents), so the page's own ones step aside.
	 */
	documentScreens?: boolean;
	/**
	 * The page only, with documentScreens: the toasts showing now, oldest
	 * first (the UI plugin draws them as a document).
	 */
	toasts?: string[];
}

export function CreateInitialUiState(): FUiState {
	return {
		loading: { visible: true, label: "Starting…", fraction: 0 },
		menu: {
			visible: false,
			mode: EMenuMode.Start,
			scenes: [],
			currentSceneId: null,
		},
		hud: { visible: true, lines: [], bars: [] },
		cursor: "locked",
	};
}

// GameLogic <-> UiWorker

export type FGameLogicToUiMessage =
	| { type: EUiMsg.Scenes; scenes: FSceneInfo[]; }
	| {
		type: EUiMsg.LoadProgress;
		sceneId: string;
		label: string;
		fraction: number;
	}
	| { type: EUiMsg.LoadFinished; sceneId: string; cursor?: FCursorMode; }
	| { type: EUiMsg.LoadFailed; sceneId: string; message: string; }
	| { type: EUiMsg.Hud; lines: string[]; }
	| { type: EUiMsg.Bars; bars: FUiBar[]; }
	| { type: EUiMsg.Toast; message: string; }
	| FChannelMessage;

/**
 * Plugins' messages on named channels, a batch of them in typed arrays (see
 * Engine/Core/Channels.ts); the UI worker passes it on between the game logic
 * worker and the page.
 */
export type FChannelMessage = {
	type: EUiMsg.Channel;
	batch: FStreamBatch;
};

export type FUiToGameLogicMessage =
	| { type: EUiMsg.LoadScene; sceneId: string; }
	| { type: EUiMsg.SetCapture; enabled: boolean; }
	| FChannelMessage;

// main <-> UiWorker

export type FMainToUiMessage =
	| { type: EUiMsg.Init; gameLogicPort: MessagePort; }
	/** document.pointerLockElement changed. */
	| { type: EUiMsg.PointerLock; locked: boolean; }
	/**
	 * requestPointerLock() was refused (no user gesture, or the browser's
	 * post-Esc cooldown).
	 */
	| { type: EUiMsg.PointerLockFailed; }
	| { type: EUiMsg.SelectScene; sceneId: string; }
	| { type: EUiMsg.Resume; }
	| { type: EUiMsg.Pause; }
	| { type: EUiMsg.SetTouch; enabled: boolean; }
	| FChannelMessage;

export type FUiToMainMessage =
	| { type: EUiMsg.State; patch: Partial<FUiState>; }
	| { type: EUiMsg.RequestPointerLock; }
	| { type: EUiMsg.ExitPointerLock; }
	| { type: EUiMsg.Toast; message: string; }
	| FChannelMessage;

/** @deprecated Use FSceneInfo. */
export type { FSceneInfo as SceneInfo };

/** @deprecated Use FUiLoadingState. */
export type { FUiLoadingState as UiLoadingState };

/** @deprecated Use FUiMenuState. */
export type { FUiMenuState as UiMenuState };

/** @deprecated Use FUiBar. */
export type { FUiBar as UiBar };

/** @deprecated Use FUiHudState. */
export type { FUiHudState as UiHudState };

/** @deprecated Use FUiState. */
export type { FUiState as UiState };

/** @deprecated Use FGameLogicToUiMessage. */
export type { FGameLogicToUiMessage as GameLogicToUiMessage };

/** @deprecated Use FChannelMessage. */
export type { FChannelMessage as ChannelMessage };

/** @deprecated Use FUiToGameLogicMessage. */
export type { FUiToGameLogicMessage as UiToGameLogicMessage };

/** @deprecated Use FMainToUiMessage. */
export type { FMainToUiMessage as MainToUiMessage };

/** @deprecated Use FUiToMainMessage. */
export type { FUiToMainMessage as UiToMainMessage };
