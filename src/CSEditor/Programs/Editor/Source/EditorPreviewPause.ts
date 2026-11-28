// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type FPreviewPauseRequest = { id: number; paused: boolean };

/** Matches pause acknowledgements to the current preview request. */
export class CSEditorPreviewPause {
	private _paused: boolean | null = null;
	private _id = 0;
	private _pending: FPreviewPauseRequest | null = null;

	public get Paused(): boolean | null { return this._paused; }
	public get CanRequest(): boolean { return this._paused !== null && this._pending === null; }

	public Reset(paused: boolean | null): void {
		this._paused = paused;
		this._pending = null;
	}

	public Begin(): FPreviewPauseRequest | null {
		if (!this.CanRequest) return null;
		return this._pending = { id: ++this._id, paused: !this._paused };
	}

	public Finish(result: { id: number; ok: boolean }): FPreviewPauseRequest | null {
		const request = this._pending;
		if (!request || result.id !== request.id) return null;
		this.Reset(result.ok ? request.paused : null);
		return request;
	}
}

/** @deprecated Use FPreviewPauseRequest. */
export type { FPreviewPauseRequest as PreviewPauseRequest };

/** @deprecated Use CSEditorPreviewPause. */
export { CSEditorPreviewPause as EditorPreviewPause };
