// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EMenuMode } from "../../Workers/Common/CommonEnums";
import type { FUiState } from "../../Workers/Protocol/UiProtocol";
import type { CSDevConsole } from "../Diagnostics/Console/DevConsole";

/**
 * The page's menu and loading screen, for a plugin that draws them (the UI
 * plugin draws them as UI documents): their state (kept by the UI worker,
 * mirrored on the page), the game's title, and what the player can do. Resume
 * and SelectScene must be called from a click handler: taking the mouse needs a
 * user gesture.
 */
export interface IPageUi {
	readonly State: FUiState;
	readonly Title: string;
	Resume(): void;
	SelectScene( sceneId: string ): void;
	/**
	 * Whether the menu is the start one (Play) rather than the pause one
	 * (Resume).
	 */
	IsStartMenu(): boolean;
	/** The touch scheme's pause button. */
	Pause(): void;
	/** The touch scheme on or off (on: the game doesn't take the mouse). */
	SetTouchMode( enabled: boolean ): void;
	/**
	 * The plugin draws the menu and the loading screen from now on: the page's
	 * own ones step aside.
	 */
	UseDocumentScreens(): void;
	/**
	 * The developer console of a dev build (null in a release one, and until
	 * the workers start).
	 */
	readonly Console: CSDevConsole | null;
	/** Calls back with the console once it exists (at once if it does). */
	OnConsole( listener: ( console: CSDevConsole ) => void ): void;
}

/** What the page links: its store (state + actions). */
interface IPageStore {
	readonly State: FUiState;
	Actions: {
		Resume(): void;
		SelectScene( sceneId: string ): void;
		Pause(): void;
		SetTouchMode( enabled: boolean ): void;
	};
}

let current: IPageUi | null = null;

let pageConsole: CSDevConsole | null = null;

const consoleListeners: ( ( console: CSDevConsole ) => void )[] = [];

/** The page's developer console, once it exists (CSDevConsoleBridge). */
export function SetPageConsole( console: CSDevConsole | null ): void {
	pageConsole = console;
	if ( console ) {
		for ( const listener of consoleListeners.splice( 0 ) ) {
			listener( console );
		}
	}
}

/** The page links its store at startup, before its modules load. */
export function LinkPageUi( store: IPageStore, title: string ): void {
	current = {
		State: store.State,
		Title: title,
		// The store's actions are set later (by the UI bridge): read them at
		// the time of the click.
		Resume: () => store.Actions.Resume(),
		SelectScene: ( sceneId ) => store.Actions.SelectScene( sceneId ),
		IsStartMenu: () => store.State.menu.mode === EMenuMode.Start,
		Pause: () => store.Actions.Pause(),
		SetTouchMode: ( enabled ) => store.Actions.SetTouchMode( enabled ),
		UseDocumentScreens: () => {
			store.State.documentScreens = true;
		},
		get Console() {
			return pageConsole;
		},
		OnConsole: ( listener ) => {
			if ( pageConsole ) {
				listener( pageConsole );
			}
			else {
				consoleListeners.push( listener );
			}
		},
	};
}

export function GetPageUi(): IPageUi | null {
	return current;
}

/** @deprecated Use IPageUi. */
export type { IPageUi as PageUi };
