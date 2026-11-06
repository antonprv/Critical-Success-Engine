// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Trace } from "../../Engine/Diagnostics/Trace";
import { RendOpType } from "../Common/CommonEnums";
import type {
	GameLogicToRenderMessage,
} from "../Protocol/RenderGameLogicProtocol";
import { CpuFrameFifo } from "./CpuFrameFifo";

type Payload = { readonly Message: GameLogicToRenderMessage; }
	| { readonly Run: () => void; };

export interface FifoRenderCallbacks {
	/** Enqueue a future frontend turn; never invoke it inline. */
	Schedule( run: () => void ): void;
	Request( frameId: number ): void;
	/** Consume owned messages at the backend head, never on receipt. */
	Apply( message: GameLogicToRenderMessage ): void;
	/** Notify the independently scheduled backend that work is available. */
	Wake(): void;
	Drawn?( frameId: number ): void;
}

/**
 * A packet frontend and CPU backend with independent N-1 frame fences.
 * Messages keep their order and ownership until backend consumption.
 * GPU admission is the caller's job, between Service and Prepare; only
 * After (following a real draw) completes an ordinary frame's CPU fence.
 */
export class FifoRenderDriver {
	private readonly _fifo: CpuFrameFifo<Payload>;

	private _started = false;

	private _scheduled = false;

	private _activeFrame = 0;

	public constructor( private readonly _callbacks: FifoRenderCallbacks ) {
		this._fifo = new CpuFrameFifo( () => {
			this.Publish();
			this.Kick();
		} );
	}

	public get Counters(): Record<string, number> {
		return {
			fifoGameIssued: this._fifo.GameIssued,
			fifoReceived: this._fifo.Received,
			fifoRenderCompleted: this._fifo.RenderCompleted,
			fifoRhiCompleted: this._fifo.RhiCompleted,
			fifoRenderPending: this._fifo.RenderPending,
			fifoRhiPending: this._fifo.RhiPending,
		};
	}

	public Start(): void {
		this._started = true;
		this.Kick();
	}

	public Receive( message: GameLogicToRenderMessage ): void {
		const payload: Payload = { Message: message };

		if ( message.operation === RendOpType.Frame ) {
			this._fifo.Receive( message.frameId, payload );
		} else {
			this._fifo.Control( payload );
		}
		this.Publish();
		this.Kick();
	}

	/** SDF/assets/settings share backend ordering with GameLogic packets. */
	public External( run: () => void ): void {
		this._fifo.Control( { Run: run } );
		this.Kick();
	}

	private Kick(): void {
		if ( this._started && !this._scheduled ) {
			this._scheduled = true;
			this._callbacks.Schedule( this._frontend );
		}
	}

	private readonly _frontend = (): void => {
		this._scheduled = false;
		while ( this._fifo.GameIssued - this._fifo.Received < 2
			&& this._fifo.CanIssue ) {
			const frameId = this._fifo.Issue();

			this.Publish();
			this._callbacks.Request( frameId );
		}
		if ( this._fifo.Dispatch() ) {
			this._callbacks.Wake();
		}
	};

	/** Control and loading work can finish without a GPU draw. */
	public Service(): void {
		if ( this._activeFrame !== 0 ) {
			return;
		}
		let packet = this._fifo.PeekRhi();

		while ( packet ) {
			const payload = packet.Payload;

			if ( "Message" in payload ) {
				const message = payload.Message;

				if ( message.operation === RendOpType.Frame
					&& !message.loading ) {
					return;
				}
				this._callbacks.Apply( message );
			} else {
				payload.Run();
			}
			this._fifo.CompleteRhi( packet.FrameId );
			packet = this._fifo.PeekRhi();
		}
	}

	/** Called only after GPU/time admission; prepare exactly one frame. */
	public Prepare(): boolean {
		if ( this._activeFrame !== 0 ) {
			return false;
		}
		const packet = this._fifo.PeekRhi();
		const payload = packet?.Payload;

		if ( !payload || !( "Message" in payload )
			|| payload.Message.operation !== RendOpType.Frame
			|| payload.Message.loading ) {
			return false;
		}
		this._callbacks.Apply( payload.Message );
		this._activeFrame = packet!.FrameId;
		return true;
	}

	public After(): void {
		const frameId = this._activeFrame;

		if ( frameId !== 0 ) {
			this._fifo.CompleteRhi( frameId );
			this._activeFrame = 0;
			this._callbacks.Drawn?.( frameId );
		}
	}

	private Publish(): void {
		if ( !Trace.Recording ) {
			return;
		}
		for ( const [name, value] of Object.entries( this.Counters ) ) {
			Trace.Counter( name, value );
		}
		Trace.SetWaiting( "fifo.gameCpuFence", !this._fifo.CanIssue );
		Trace.SetWaiting( "fifo.renderCpuFence",
			this._fifo.PendingRenderFence !== 0 );
	}
}
