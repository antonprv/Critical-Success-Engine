// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers } from "@cse/datastream";
import { CSChannelHub } from "../../Engine/Core/Channels";
import { Notify } from "quasar";
import type { IUiActions, CSUiStore } from "../../Ui/UiStore";
import type { FMainToUiMessage, FUiToMainMessage } from "../Protocol/UiProtocol";
import type { CSGameWorkers } from "./GameWorkers";
import { EUiMsg } from "../Common/CommonEnums";

/**
 * Main-thread end of the UI worker: applies its state patches to the Vue store,
 * and turns the DOM facts only the main thread can know (pointer lock changes)
 * into messages for it. Pointer lock itself is also requested here - the
 * browser insists on doing that from the main thread.
 */
export class CSUiBridge implements IUiActions {
	private readonly _workers: CSGameWorkers;

	private readonly _canvas: HTMLCanvasElement;

	private readonly _store: CSUiStore;

	/** The touch scheme is on: no pointer lock to ask for. */
	private _touch = false;

	private readonly _channels: CSChannelHub;

	public constructor(
		workers: CSGameWorkers,
		canvas: HTMLCanvasElement,
		store: CSUiStore,
		channels: CSChannelHub = new CSChannelHub(),
	) {
		this._workers = workers;
		this._canvas = canvas;
		this._store = store;
		store.Actions = this;

		workers.UiWorker.onmessage = (
			event: MessageEvent<FUiToMainMessage>,
		) => this.OnMessageInternal( event.data );
		// Plugins on the page (the UI host) talk to their game-side halves
		// through the UI worker.
		this._channels = channels;
		channels.ConnectBatched(
			( batch ) => workers.UiWorker.postMessage(
				{ type: EUiMsg.Channel, batch },
				BatchBuffers( batch ),
			),
		);

		document.addEventListener( "pointerlockchange", () => {
			this.SendInternal(
				{
					type: EUiMsg.PointerLock,
					locked: document.pointerLockElement === this._canvas,
				},
			);
		} );
		document.addEventListener(
			"pointerlockerror",
			() => this.SendInternal( { type: EUiMsg.PointerLockFailed } ),
		);
		// Esc while playing a free-cursor scene: no pointer lock for the
		// browser to release, so the page asks for the menu.
		window.addEventListener( "keydown", ( event ) => {
			const state = this._store.State;

			if ( event.code === "Escape"
					&& ( state.cursor === "free"
				|| this._touch )
					&& !state.menu.visible
					&& !state.loading.visible ) {
				this.SendInternal( { type: EUiMsg.Pause } );
			}
		} );
	}

	private SendInternal( message: FMainToUiMessage ): void {
		this._workers.UiWorker.postMessage( message );
	}

	private OnMessageInternal( message: FUiToMainMessage ): void {
		switch ( message.type ) {
			case EUiMsg.State:
				this._store.ApplyPatch( message.patch );
				break;
			case EUiMsg.RequestPointerLock:
				this.RequestPointerLockInternal();
				break;
			case EUiMsg.ExitPointerLock:
				document.exitPointerLock();
				break;
			case EUiMsg.Channel:
				this._channels.Receive( message.batch );
				break;
			case EUiMsg.Toast:
				if ( this._store.State.documentScreens ) {
					this.ShowToastInternal( message.message );
				}
				else {
					Notify.create(
						{
							message: message.message,
							color: "grey-9",
							textColor: "grey-3",
						},
					);
				}
				break;
		}
	}

	/**
	 * A toast for the document that draws them (the page's state): at most four
	 * at a time, each gone after four seconds.
	 */
	private ShowToastInternal( text: string ): void {
		const state = this._store.State;
		state.toasts = [...( state.toasts ?? [] ), text].slice( -4 );
		setTimeout( () => {
			const index = state.toasts!.indexOf( text );

			if ( index >= 0 ) {
				state.toasts = state.toasts!.filter( ( _, i ) => i !== index );
			}
		}, 4000 );
	}

	/**
	 * Browsers refuse without a recent user gesture (and for a short while
	 * after Esc): that surfaces as pointer-lock-failed.
	 */
	private RequestPointerLockInternal(): void {
		try {
			const result = this._canvas.requestPointerLock() as unknown;

			if ( result instanceof Promise ) {
				result.catch(
					() => this.SendInternal( { type: EUiMsg.PointerLockFailed } ),
				);
			}
		} catch {
			this.SendInternal( { type: EUiMsg.PointerLockFailed } );
		}
	}

	//#region UiActions (called by Vue components)

	public Resume(): void {
		// Straight from the click handler: this call is the user gesture the
		// browser requires. A free-cursor scene doesn't take the mouse.
		if ( this._store.State.cursor !== "free" && !this._touch ) {
			this.RequestPointerLockInternal();
		}
		this.SendInternal( { type: EUiMsg.Resume } );
	}

	public Pause(): void {
		this.SendInternal( { type: EUiMsg.Pause } );
	}

	public SetTouchMode( enabled: boolean ): void {
		this._touch = enabled;
		this.SendInternal( { type: EUiMsg.SetTouch, enabled } );
	}

	public SelectScene( sceneId: string ): void {
		this.SendInternal( { type: EUiMsg.SelectScene, sceneId } );
	}

	//#endregion
}

// Keep the constructor name exposed through existing runtime objects.
Object.defineProperty( CSUiBridge, "name", { value: "UiBridge" } );

/** @deprecated Use CSUiBridge. */
export { CSUiBridge as UiBridge };
