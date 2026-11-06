// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A packet owns its payload until its backend CPU work completes. */
export interface CpuFramePacket<T> {
	/** Zero identifies ordered control work, without advancing frame fences. */
	readonly FrameId: number;
	readonly Payload: T;
}

interface Node<T> extends CpuFramePacket<T> {
	Next: Node<T> | null;
}

/**
 * Two independent N-1 CPU fences: Game waits for Render N-1; after
 * dispatching N, Render waits for RHI N-1. Completion is CPU execution, not
 * a GPU notification. Received packets stay FIFO; none are merged.
 *
 * The caller schedules separate frontend/backend tasks. Progress callbacks
 * observe committed state and must schedule work rather than recurse here.
 * Payloads are already owned by the caller (e.g. transferred messages); this
 * queue never clones, changes or returns their buffers prematurely.
 */
export class CpuFrameFifo<T> {
	private _issued = 0;

	private _received = 0;

	private _renderCompleted = 0;

	private _rhiCompleted = 0;

	private _pendingRenderFence = 0;

	private _renderFirst: Node<T> | null = null;

	private _renderLast: Node<T> | null = null;

	private _rhiFirst: Node<T> | null = null;

	private _rhiLast: Node<T> | null = null;

	private _renderPending = 0;

	private _rhiPending = 0;

	public constructor( private readonly _onProgress: () => void ) {
	}

	public get GameIssued(): number {
		return this._issued;
	}

	public get Received(): number {
		return this._received;
	}

	public get RenderCompleted(): number {
		return this._renderCompleted;
	}

	public get RhiCompleted(): number {
		return this._rhiCompleted;
	}

	public get RenderPending(): number {
		return this._renderPending;
	}

	public get RhiPending(): number {
		return this._rhiPending;
	}

	public get PendingRenderFence(): number {
		return this._pendingRenderFence;
	}

	/** The next game tick can begin after Render has completed its N-1. */
	public get CanIssue(): boolean {
		return this._issued < this._renderCompleted + 2;
	}

	public Issue(): number {
		if ( !this.CanIssue ) {
			throw new Error( "The previous render CPU fence is pending" );
		}
		return ++this._issued;
	}

	/** Replies use request IDs, including loading replies, without gaps. */
	public Receive( frameId: number, payload: T ): void {
		if ( frameId !== this._received + 1 || frameId > this._issued ) {
			throw new Error( "A frame reply is unissued or out of order" );
		}
		this._received = frameId;
		this.Enqueue( frameId, payload );
	}

	/** Controls share ordering with frames, but never manufacture a fence. */
	public Control( payload: T ): void {
		this.Enqueue( 0, payload );
	}

	private Enqueue( frameId: number, payload: T ): void {
		const node: Node<T> = {
			FrameId: frameId,
			Payload: payload,
			Next: null,
		};

		if ( this._renderLast ) {
			this._renderLast.Next = node;
		} else {
			this._renderFirst = node;
		}
		this._renderLast = node;
		this._renderPending++;
	}

	/** Dispatch one frontend packet, then wait for the previous RHI frame. */
	public Dispatch(): boolean {
		if ( this._pendingRenderFence !== 0 || !this._renderFirst ) {
			return false;
		}
		const node = this._renderFirst;

		this._renderFirst = node.Next;
		if ( !this._renderFirst ) {
			this._renderLast = null;
		}
		this._renderPending--;
		node.Next = null;
		if ( this._rhiLast ) {
			this._rhiLast.Next = node;
		} else {
			this._rhiFirst = node;
		}
		this._rhiLast = node;
		this._rhiPending++;
		if ( node.FrameId !== 0 ) {
			if ( this._rhiCompleted >= node.FrameId - 1 ) {
				this._renderCompleted = node.FrameId;
			} else {
				this._pendingRenderFence = node.FrameId;
			}
		}
		this._onProgress();
		return true;
	}

	public PeekRhi(): CpuFramePacket<T> | null {
		return this._rhiFirst;
	}

	/**
	 * Complete only the backend head, after its CPU work. An explicit ID can
	 * reject stale task completions; normal replies were validated on receipt.
	 */
	public CompleteRhi( expectedFrameId?: number ): CpuFramePacket<T> {
		const node = this._rhiFirst;

		if ( !node || ( expectedFrameId !== undefined
			&& expectedFrameId !== node.FrameId ) ) {
			throw new Error( "The RHI CPU completion does not match its head" );
		}
		this._rhiFirst = node.Next;
		if ( !this._rhiFirst ) {
			this._rhiLast = null;
		}
		node.Next = null;
		this._rhiPending--;
		if ( node.FrameId !== 0 ) {
			this._rhiCompleted = node.FrameId;
			if ( this._pendingRenderFence !== 0
				&& this._rhiCompleted >= this._pendingRenderFence - 1 ) {
				this._renderCompleted = this._pendingRenderFence;
				this._pendingRenderFence = 0;
			}
		}
		this._onProgress();
		return node;
	}
}
