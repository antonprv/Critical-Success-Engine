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

export interface SceneInfo {
	id: string;
	name: string;
	description: string;
}

export interface UiLoadingState {
	visible: boolean;
	label: string;
	fraction: number;
}

export interface UiMenuState {
	visible: boolean;
	mode: EMenuMode;
	scenes: SceneInfo[];
	currentSceneId: string | null;
}

/** A labelled progress bar on the HUD (health, stamina...). `value` is 0..1. */
export interface UiBar {
	id: string;
	label: string;
	value: number;
}

export interface UiHudState {
	visible: boolean;
	lines: string[];
	bars: UiBar[];
}

export interface UiState {
	loading: UiLoadingState;
	menu: UiMenuState;
	hud: UiHudState;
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

export function CreateInitialUiState(): UiState {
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

export type GameLogicToUiMessage =
	| { type: EUiMsg.Scenes; scenes: SceneInfo[]; }
	| {
		type: EUiMsg.LoadProgress;
		sceneId: string;
		label: string;
		fraction: number;
	}
	| { type: EUiMsg.LoadFinished; sceneId: string; cursor?: FCursorMode; }
	| { type: EUiMsg.LoadFailed; sceneId: string; message: string; }
	| { type: EUiMsg.Hud; lines: string[]; }
	| { type: EUiMsg.Bars; bars: UiBar[]; }
	| { type: EUiMsg.Toast; message: string; }
	| ChannelMessage;

/**
 * Plugins' messages on named channels, a batch of them in typed arrays (see
 * Engine/Core/Channels.ts); the UI worker passes it on between the game logic
 * worker and the page.
 */
export type ChannelMessage = {
	type: EUiMsg.Channel;
	batch: FStreamBatch;
};

export type UiToGameLogicMessage =
	| { type: EUiMsg.LoadScene; sceneId: string; }
	| { type: EUiMsg.SetCapture; enabled: boolean; }
	| ChannelMessage;

// main <-> UiWorker

export type MainToUiMessage =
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
	| ChannelMessage;

export type UiToMainMessage =
	| { type: EUiMsg.State; patch: Partial<UiState>; }
	| { type: EUiMsg.RequestPointerLock; }
	| { type: EUiMsg.ExitPointerLock; }
	| { type: EUiMsg.Toast; message: string; }
	| ChannelMessage;
