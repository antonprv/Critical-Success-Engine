// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export type FPreviewPoseRequest = { id: number; expectedSceneId?: string; membershipOnly?: true; knownMembershipRevision?: string; };

/** Schedules one live pose request at a time and rejects stale replies. */
export class CSEditorLivePoseRequests {
	private _id = 0;
	private _pending: FPreviewPoseRequest | null = null;
	private _timer: ReturnType<typeof setTimeout> | undefined;

	public constructor(private readonly _isOpen: () => boolean) {}

	public Request(immediate: boolean, publish: (request: FPreviewPoseRequest) => void): void {
		if (!this._isOpen() || this._pending || this._timer !== undefined) return;
		const send = (): void => {
			this._timer = undefined;
			if (!this._isOpen()) return;
			const request = { id: ++this._id };
			this._pending = request;
			publish(request);
		};
		if (immediate) send();
		else this._timer = setTimeout(send, 50);
	}

	public Accept(id: number): boolean {
		if (!this._isOpen() || this._pending?.id !== id) return false;
		this._pending = null;
		return true;
	}

	public Reset(): void {
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this._id++;
		this._pending = null;
	}
}

/** @deprecated Use FPreviewPoseRequest. */
export type { FPreviewPoseRequest as PreviewPoseRequest };

/** @deprecated Use CSEditorLivePoseRequests. */
export { CSEditorLivePoseRequests as EditorLivePoseRequests };
