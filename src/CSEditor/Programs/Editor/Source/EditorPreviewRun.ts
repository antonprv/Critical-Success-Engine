// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

type FEditorPreviewPlayState = "stopped" | "starting" | "open";

/** Tracks preview launch and invalidates requests when the preview stops. */
export class CSEditorPreviewRun {
	private _state: FEditorPreviewPlayState = "stopped";
	private _request = 0;

	public get State(): FEditorPreviewPlayState { return this._state; }

	public Start(): number {
		this._state = "starting";
		return ++this._request;
	}

	public IsCurrent(request: number): boolean { return request === this._request; }

	public Open(): void { this._state = "open"; }

	public Stop(): void {
		this._request++;
		this._state = "stopped";
	}
}

/** @deprecated Use CSEditorPreviewRun. */
export { CSEditorPreviewRun as EditorPreviewRun };
