// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { GameLogicMsg, PhysicsMsg } from "../Common/CommonEnums";
import type { GameLogicToMainMessage } from "../Protocol/GameLogicProtocol";

/**
 * Coordinates frame updates and physics; this does not pause audio or SDF work.
 */
export class FramePause {
	private _nextToken = 0;

	private _pending: { token: number; promise: Promise<void>;
		resolve: () => void; reject: ( error: Error ) => void; } | null = null;

	private _paused = false;

	private _disposed = false;

	private readonly _message = (
		event: MessageEvent<GameLogicToMainMessage>,
	): void => {
		const pending = this._pending;

		if ( event.data?.type !== "frame-pause-ready"
			|| pending === null
			|| event.data.token !== pending.token ) {
			return;
		}
		this._pending = null;
		this._paused = true;
		pending.resolve();
	};

	public constructor(
		private readonly _logic: Worker,
		private readonly _physics: Worker | null,
	) {
		_logic.addEventListener( "message", this._message );
	}

	public Pause(): Promise<void> {
		if ( this._disposed ) {
			return Promise.reject(
				new Error( "The game is closed" ),
			);
		}
		if ( this._paused ) {
			return Promise.resolve();
		}
		if ( this._pending ) {
			return this._pending.promise;
		}
		const token = ++this._nextToken;
		let resolve!: () => void;
		let reject!: ( error: Error ) => void;
		const promise = new Promise<void>( ( done, fail ) => {
			resolve = done; reject = fail;
		} );

		this._pending = { token, promise, resolve, reject };
		try {
			this._logic.postMessage(
				{ type: GameLogicMsg.AwaitPhysicsPause, token },
			);
			this._physics?.postMessage( {
				type: PhysicsMsg.SetRunning, running: false, pauseToken: token,
			} );
		} catch ( error ) {
			this._pending = null;
			try {
				this._logic.postMessage(
					{ type: GameLogicMsg.SetFrameUpdatesPaused, paused: false },
				);
				this._physics?.postMessage(
					{ type: PhysicsMsg.SetRunning, running: true },
				);
			} catch {
				/* A closed worker cannot be resumed. */
			}
			reject(
				error instanceof Error ? error : new Error( String( error ) ),
			);
		}
		return promise;
	}

	/** Cancel a pending request or resume the two loops. */
	public Resume(): void {
		if ( this._disposed || ( !this._paused && !this._pending ) ) {
			return;
		}
		const pending = this._pending;

		this._pending = null;
		this._paused = false;
		pending?.reject( new Error( "The pause was cancelled" ) );
		this._logic.postMessage(
			{ type: GameLogicMsg.SetFrameUpdatesPaused, paused: false },
		);
		this._physics?.postMessage(
			{ type: PhysicsMsg.SetRunning, running: true },
		);
	}

	public Dispose(): void {
		if ( this._disposed ) {
			return;
		}
		this._disposed = true;
		this._logic.removeEventListener( "message", this._message );
		this._pending?.reject( new Error( "The game is closed" ) );
		this._pending = null;
	}
}
