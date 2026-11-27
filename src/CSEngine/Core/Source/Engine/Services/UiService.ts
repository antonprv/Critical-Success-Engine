// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { FCursorMode } from "../Core/EntityManifest";
import type {
	FGameLogicToUiMessage,
	FSceneInfo,
	FUiBar,
} from "../../Workers/Protocol/UiProtocol";
import { EUiMsg } from "../../Workers/Common/CommonEnums";

/**
 * GameLogic's handle on the UI. HUD lines are keyed per owner and sent at most
 * every `HudIntervalMs`.
 */
export class CSUiService {
	private static readonly HudIntervalMs = 100;

	private readonly _port: MessagePort;

	private readonly _hud = new Map<string, string>();

	private readonly _bars = new Map<string, FUiBar>();

	private bBarsDirty = false;

	private bHudDirty = false;

	private _lastHudSend = 0;

	public constructor( port: MessagePort ) {
		this._port = port;
	}

	private PostInternal( message: FGameLogicToUiMessage ): void {
		this._port.postMessage( message );
	}

	public PublishScenes( scenes: FSceneInfo[] ): void {
		this.PostInternal( { type: EUiMsg.Scenes, scenes } );
	}

	public LoadProgress(
		sceneId: string,
		label: string,
		fraction: number,
	): void {
		this.PostInternal( { type: EUiMsg.LoadProgress, sceneId, label, fraction } );
	}

	/**
	 * The scene is ready; its cursor mode says whether the game takes the
	 * mouse.
	 */
	public LoadFinished(
		sceneId: string,
		cursor: FCursorMode = "locked",
	): void {
		this.PostInternal( { type: EUiMsg.LoadFinished, sceneId, cursor } );
	}

	public LoadFailed( sceneId: string, message: string ): void {
		this.PostInternal( { type: EUiMsg.LoadFailed, sceneId, message } );
	}

	public Toast( message: string ): void {
		this.PostInternal( { type: EUiMsg.Toast, message } );
	}

	/**
	 * Pass `null` to remove the line. Lines are shown in key insertion order.
	 */
	public SetHud( key: string, text: string | null ): void {
		if ( text === null ) {
			if ( this._hud.delete( key ) ) {
				this.bHudDirty = true;
			}
			return;
		}
		if ( this._hud.get( key ) !== text ) {
			this._hud.set( key, text );
			this.bHudDirty = true;
		}
	}

	/** A progress bar (`value` 0..1); pass `null` to remove it. */
	public SetBar( id: string, label: string, value: number | null ): void {
		if ( value === null ) {
			if ( this._bars.delete( id ) ) {
				this.bBarsDirty = true;
			}
			return;
		}
		const clamped = FMath.Min( 1, FMath.Max( 0, value ) );
		const old = this._bars.get( id );

		if ( !old || old.label !== label || old.value !== clamped ) {
			this._bars.set( id, { id, label, value: clamped } );
			this.bBarsDirty = true;
		}
	}

	public ClearHud(): void {
		if ( this._hud.size > 0 ) {
			this.bHudDirty = true;
		}
		if ( this._bars.size > 0 ) {
			this.bBarsDirty = true;
		}
		this._hud.clear();
		this._bars.clear();
	}

	/** Called by the runtime once per frame. */
	public Flush( nowMs: number ): void {
		if ( ( !this.bHudDirty && !this.bBarsDirty )
			|| nowMs - this._lastHudSend < CSUiService.HudIntervalMs ) {
			return;
		}
		this._lastHudSend = nowMs;

		if ( this.bHudDirty ) {
			this.bHudDirty = false;
			this.PostInternal( { type: EUiMsg.Hud, lines: [...this._hud.values()] } );
		}
		if ( this.bBarsDirty ) {
			this.bBarsDirty = false;
			this.PostInternal( { type: EUiMsg.Bars, bars: [...this._bars.values()] } );
		}
	}
}

/** @deprecated Use CSUiService. */
export { CSUiService as UiService };
