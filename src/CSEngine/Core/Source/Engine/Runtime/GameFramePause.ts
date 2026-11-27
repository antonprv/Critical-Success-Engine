// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSInputService } from "../Services/InputService";
import type { CSSdfService } from "../Services/SdfService";

/** Coordinates the physics and SDF acknowledgments for a paused frame. */
export class CSGameFramePause {
	private bIsPaused = false;

	private _awaitPhysicsPause: number | null = null;

	private _lastPhysicsPause: number | null = null;

	public constructor(
		private readonly bHasPhysics: boolean,
		private readonly _input: Pick<CSInputService, "SetFramePaused">,
		private readonly _sdf: Pick<CSSdfService, "SetFramePaused">,
		private readonly _resetFrameClock: () => void,
		private readonly _ready: ( token: number ) => void,
	) {
	}

	public get Paused(): boolean {
		return this.bIsPaused;
	}

	public SetPaused( paused: boolean ): void {
		this._awaitPhysicsPause = null;
		this._lastPhysicsPause = null;
		this.SetFramePausedInternal( paused );
	}

	public AwaitPhysics( token: number ): void {
		this._awaitPhysicsPause = token;
		this.TryFinishPauseInternal();
	}

	public PhysicsPaused( token: number ): void {
		this._lastPhysicsPause = token;
		this.TryFinishPauseInternal();
	}

	private TryFinishPauseInternal(): void {
		const token = this._awaitPhysicsPause;

		if ( token === null || ( this.bHasPhysics
			&& this._lastPhysicsPause !== token ) ) {
			return;
		}
		this._awaitPhysicsPause = null;
		this._lastPhysicsPause = null;
		this.SetFramePausedInternal( true, {
			Token: token, Ready: () => this._ready( token ),
		} );
	}

	private SetFramePausedInternal(
		paused: boolean,
		request?: { Token: number; Ready: () => void; },
	): void {
		if ( this.bIsPaused === paused && !request ) {
			return;
		}
		if ( this.bIsPaused !== paused ) {
			this.bIsPaused = paused;
			this._input.SetFramePaused( paused );
			this._resetFrameClock();
		}
		this._sdf.SetFramePaused( paused, request );
	}
}

/** @deprecated Use CSGameFramePause. */
export { CSGameFramePause as GameFramePause };
