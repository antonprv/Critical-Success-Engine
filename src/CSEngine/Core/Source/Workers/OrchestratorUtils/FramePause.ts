// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EGameLogicMsg, EPhysicsMsg } from "../Common/CommonEnums";
import type { FGameLogicToMainMessage } from "../Protocol/GameLogicProtocol";

const PauseTimeoutMs = 10000;

/**
 * Coordinates frame updates and physics and reports committed pause changes.
 */
export class CSFramePause {
	private _nextToken = 0;

	private _pending: { token: number; promise: Promise<void>;
		resolve: () => void; reject: ( error: Error ) => void;
		timer: ReturnType<typeof setTimeout>; } | null = null;

	private _paused = false;

	private _disposed = false;

	private readonly _message = (
		event: MessageEvent<FGameLogicToMainMessage>,
	): void => {
		const pending = this._pending;

		if ( event.data?.type !== "frame-pause-ready"
			|| pending === null
			|| event.data.token !== pending.token ) {
			return;
		}
		clearTimeout( pending.timer );
		this._pending = null;
		this._paused = true;
		this._onPaused?.( true );
		pending.resolve();
	};

	public constructor(
		private readonly _logic: Worker,
		private readonly _physics: Worker | null | ( () => Worker | null ),
		private readonly _onPaused?: ( paused: boolean ) => void,
	) {
		_logic.addEventListener( "message", this._message );
	}

	private PhysicsInternal(): Worker | null {
		return typeof this._physics === "function"
			? this._physics() : this._physics;
	}

	/**
	 * Deliver a pause barrier requested before the physics endpoint existed.
	 */
	public PhysicsStarted(): void {
		const token = this._pending?.token;

		if ( token !== undefined ) {
			this.PhysicsInternal()?.postMessage( {
				type: EPhysicsMsg.SetRunning, running: false, pauseToken: token,
			} );
		}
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

		const timer = setTimeout( () => {
			if ( this._pending?.token !== token ) {
				return;
			}
			this._pending = null;
			this.TryResumeWorkersInternal();
			reject( new Error( "The pause timed out" ) );
		}, PauseTimeoutMs );

		this._pending = { token, promise, resolve, reject, timer };
		try {
			this._logic.postMessage(
				{ type: EGameLogicMsg.AwaitPhysicsPause, token },
			);
			this.PhysicsInternal()?.postMessage( {
				type: EPhysicsMsg.SetRunning, running: false, pauseToken: token,
			} );
		} catch ( error ) {
			clearTimeout( timer );
			this._pending = null;
			this.TryResumeWorkersInternal();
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
		const wasPaused = this._paused;

		this._paused = false;
		if ( pending ) {
			clearTimeout( pending.timer );
		}
		pending?.reject( new Error( "The pause was cancelled" ) );
		let error: unknown;
		let failed = false;

		try {
			this._logic.postMessage(
				{ type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false },
			);
		} catch ( cause ) {
			error = cause;
			failed = true;
		}
		try {
			this.PhysicsInternal()?.postMessage(
				{ type: EPhysicsMsg.SetRunning, running: true },
			);
		} catch ( cause ) {
			if ( !failed ) {
				error = cause;
			}
			failed = true;
		}
		if ( wasPaused ) {
			this._onPaused?.( false );
		}
		if ( failed ) {
			throw error;
		}
	}

	private TryResumeWorkersInternal(): void {
		try {
			this._logic.postMessage(
				{ type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false },
			);
		} catch {
			/* A closed worker cannot be resumed. */
		}
		try {
			this.PhysicsInternal()?.postMessage(
				{ type: EPhysicsMsg.SetRunning, running: true },
			);
		} catch {
			/* A closed worker cannot be resumed. */
		}
	}

	public Dispose(): void {
		if ( this._disposed ) {
			return;
		}
		this._disposed = true;
		this._logic.removeEventListener( "message", this._message );
		if ( this._pending ) {
			clearTimeout( this._pending.timer );
		}
		this._pending?.reject( new Error( "The game is closed" ) );
		this._pending = null;
	}
}

/** @deprecated Use CSFramePause. */
export { CSFramePause as FramePause };
