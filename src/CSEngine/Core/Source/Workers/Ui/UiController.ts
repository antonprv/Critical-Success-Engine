// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FCursorMode } from "../../Engine/Core/EntityManifest";
import {
	CreateInitialUiState,
	type FGameLogicToUiMessage,
	type FMainToUiMessage,
	type FUiState,
	type FUiToGameLogicMessage,
	type FUiToMainMessage,
} from "../Protocol/UiProtocol";
import { EMenuMode, EUiMsg } from "../Common/CommonEnums";

export const enum EUiPhase {
	/** Waiting for the first scene to finish loading. */
	Booting = 0,
	/** A scene is being (un)loaded; the loading overlay is up. */
	Loading,
	/** Scene is ready, the pointer lock request is in flight. */
	AwaitingLock,
	/** Pointer is locked, the game has input. */
	Playing,
	/** Pointer is free: the menu is up. */
	Menu,
}

/**
 * The UI state machine, run in UiWorker. No DOM and no worker globals, so it is
 * unit-tested directly.
 *
 * boot -> loading -> load-finished -> request pointer lock
 *     lock granted -> playing; lock refused -> start menu (browsers need a
 *     click)
 *   Esc (lock lost) -> paused menu; pick a scene -> loading -> request pointer
 *   lock again
 */
export class CSUiController {
	private readonly _toMain: ( message: FUiToMainMessage ) => void;

	private readonly _toGameLogic: ( message: FUiToGameLogicMessage ) => void;

	private readonly _state: FUiState = CreateInitialUiState();

	private _phase: EUiPhase = EUiPhase.Booting;

	private _touch = false;

	private _hasPlayed = false;

	/**
	 * Whether the browser currently holds the pointer lock for us (as last
	 * reported by the main thread).
	 */
	private _locked = false;

	public constructor(
		toMain: ( message: FUiToMainMessage ) => void,
		toGameLogic: ( message: FUiToGameLogicMessage ) => void,
	) {
		this._toMain = toMain;
		this._toGameLogic = toGameLogic;
		this.PushStateInternal(
			{
				loading: this._state.loading,
				menu: this._state.menu,
				hud: this._state.hud,
			},
		);
	}

	public get Phase(): EUiPhase {
		return this._phase;
	}

	public get State(): Readonly<FUiState> {
		return this._state;
	}

	//#region From GameLogic

	public OnGameLogicMessage( message: FGameLogicToUiMessage ): void {
		switch ( message.type ) {
			case EUiMsg.Channel:
				// a plugin's message: passed on as it is
				this._toMain( message );
				break;

			case EUiMsg.Scenes:
				this._state.menu = {
					...this._state.menu,
					scenes: message.scenes,
				};
				this.PushStateInternal( { menu: this._state.menu } );
				break;

			case EUiMsg.LoadProgress:
				if ( this._phase !== EUiPhase.Booting ) {
					this._phase = EUiPhase.Loading;
				}
				this._state.loading = {
					visible: true,
					label: message.label,
					fraction: message.fraction,
				};
				this.PushStateInternal( { loading: this._state.loading } );
				break;

			case EUiMsg.LoadFinished:
				this.OnLoadFinishedInternal(
					message.sceneId,
					message.cursor ?? "locked",
				);
				break;

			case EUiMsg.LoadFailed:
				this.OnLoadFailedInternal( message.message );
				break;

			case EUiMsg.Hud:
				this._state.hud = { ...this._state.hud, lines: message.lines };
				this.PushStateInternal( { hud: this._state.hud } );
				break;

			case EUiMsg.Bars:
				this._state.hud = { ...this._state.hud, bars: message.bars };
				this.PushStateInternal( { hud: this._state.hud } );
				break;

			case EUiMsg.Toast:
				this._toMain( { type: EUiMsg.Toast, message: message.message } );
				break;
		}
	}

	private OnLoadFinishedInternal( sceneId: string, cursor: FCursorMode ): void {
		this._state.loading = { visible: false, label: "", fraction: 1 };
		this._state.menu = {
			...this._state.menu,
			currentSceneId: sceneId,
			visible: false,
		};
		this._state.cursor = cursor;
		this.PushStateInternal(
			{ loading: this._state.loading, menu: this._state.menu, cursor },
		);
		if ( cursor === "free" || this._touch ) {
			// The cursor stays visible: nothing to ask the browser for. A mouse
			// still held from the last scene goes.
			if ( this._locked ) {
				this._toMain( { type: EUiMsg.ExitPointerLock } );
			}
			if ( this._hasPlayed ) {
				this.PlayWithFreeCursorInternal();
			}
			else {
				this.ShowMenuInternal( EMenuMode.Start );
			}
			return;
		}
		if ( this._locked ) {
			// A script reloaded the scene (e.g. "press R to restart") and the
			// pointer never left the game: there is nothing to request, and no
			// lock-change event will come - go straight back to playing.
			this._phase = EUiPhase.Playing;
		} else {
			this._phase = EUiPhase.AwaitingLock;
			this._toMain( { type: EUiMsg.RequestPointerLock } );
		}
	}

	private OnLoadFailedInternal( reason: string ): void {
		this._state.loading = { visible: false, label: "", fraction: 0 };
		this.ShowMenuInternal( this._hasPlayed ? EMenuMode.Paused : EMenuMode.Start );
		this.PushStateInternal( { loading: this._state.loading } );
		this._toMain(
			{ type: EUiMsg.Toast, message: `Failed to load: ${ reason }` },
		);
	}

	//#endregion

	//#region From the main thread (DOM events)

	public OnMainMessage( message: FMainToUiMessage ): void {
		switch ( message.type ) {
			case EUiMsg.Channel:
				this._toGameLogic( message );
				break;

			case EUiMsg.Init:
				break; // handled by the worker shell

			case EUiMsg.PointerLock:
				if ( message.locked ) {
					this.OnLockAcquiredInternal();
				}
				else {
					this.OnLockLostInternal();
				}
				break;

			case EUiMsg.PointerLockFailed:
				// Nothing to do while a scene is loading; the next
				// load-finished asks again.
				if ( this._phase === EUiPhase.AwaitingLock
					|| this._phase === EUiPhase.Playing ) {
					this.ShowMenuInternal(
						this._hasPlayed ? EMenuMode.Paused : EMenuMode.Start,
					);
				}
				break;

			case EUiMsg.SelectScene:
				if ( this._phase === EUiPhase.Loading
					|| this._phase === EUiPhase.Booting ) {
					return;
				}
				this._phase = EUiPhase.Loading;
				this._toGameLogic( { type: EUiMsg.SetCapture, enabled: false } );
				this._state.menu = { ...this._state.menu, visible: false };
				this._state.loading = {
					visible: true,
					label: "Loading…",
					fraction: 0,
				};
				this.PushStateInternal(
					{ menu: this._state.menu, loading: this._state.loading },
				);
				this._toGameLogic(
					{ type: EUiMsg.LoadScene, sceneId: message.sceneId },
				);
				break;

			case EUiMsg.Resume:
				// A free-cursor scene just goes on. Otherwise the main thread
				// already asked the browser for the lock inside the click
				// handler (that is the user gesture the browser demands); if
				// refused, "pointer-lock-failed" comes.
				if ( this.Free && this._phase === EUiPhase.Menu ) {
					this.PlayWithFreeCursorInternal();
				}
				break;

			case EUiMsg.SetTouch:
				// The touch scheme plays every scene without taking the mouse
				// (a phone has no pointer lock).
				this._touch = message.enabled;
				if ( message.enabled && this._locked ) {
					this._toMain( { type: EUiMsg.ExitPointerLock } );
				}
				break;

			case EUiMsg.Pause:
				// Esc in a free-cursor scene: there is no pointer lock for the
				// browser to release, so the page says so.
				if ( this.Free && this._phase === EUiPhase.Playing ) {
					this._toGameLogic(
						{ type: EUiMsg.SetCapture, enabled: false },
					);
					this.ShowMenuInternal( EMenuMode.Paused );
				}
				break;
		}
	}

	private OnLockAcquiredInternal(): void {
		this._locked = true;
		this._phase = EUiPhase.Playing;
		this._hasPlayed = true;
		this._state.menu = { ...this._state.menu, visible: false };
		this.PushStateInternal( { menu: this._state.menu } );
		this._toGameLogic( { type: EUiMsg.SetCapture, enabled: true } );
	}

	private OnLockLostInternal(): void {
		this._locked = false;
		if ( this.Free ) {
			return;
		// let go on purpose (a free-cursor scene, the touch scheme): not a
		// pause
		}
		this._toGameLogic( { type: EUiMsg.SetCapture, enabled: false } );
		if ( this._phase === EUiPhase.Playing ) {
			this.ShowMenuInternal( EMenuMode.Paused );
		}
	}

	//#endregion

	/**
	 * The game plays without taking the mouse: a free-cursor scene, or the
	 * touch scheme.
	 */
	private get Free(): boolean {
		return this._state.cursor === "free" || this._touch;
	}

	private PlayWithFreeCursorInternal(): void {
		this._phase = EUiPhase.Playing;
		this._hasPlayed = true;
		this._state.menu = { ...this._state.menu, visible: false };
		this.PushStateInternal( { menu: this._state.menu } );
		this._toGameLogic( { type: EUiMsg.SetCapture, enabled: true } );
	}

	private ShowMenuInternal( mode: EMenuMode ): void {
		this._phase = EUiPhase.Menu;
		this._state.menu = { ...this._state.menu, visible: true, mode };
		this.PushStateInternal( { menu: this._state.menu } );
	}

	private PushStateInternal( patch: Partial<FUiState> ): void {
		this._toMain( { type: EUiMsg.State, patch } );
	}
}

/** @deprecated Use EUiPhase. */
export { EUiPhase as UiPhase };

/** @deprecated Use CSUiController. */
export { CSUiController as UiController };
