// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Native pointer lock hides the cursor and restores its original OS position on exit. */
export class CSFlyCursorCapture {
	private _wanted = false;
	private _locked = false;
	private _disposed = false;
	private _pending = false;
	private readonly _document: Document | undefined;
	public constructor(private readonly _canvas: HTMLCanvasElement, private readonly _lost: () => void) {
		this._document = _canvas.ownerDocument;
		this._document?.addEventListener("pointerlockchange", this.Changed);
		this._document?.addEventListener("pointerlockerror", this.Failed);
	}
	public get Locked(): boolean { return this._document?.pointerLockElement === this._canvas; }
	public Begin(): void {
		if (this._disposed || !this._canvas.requestPointerLock || this._wanted || this._pending) return;
		this._wanted = true;
		this._pending = true;
		try {
			// Chromium/Electron and older void-returning implementations are both supported.
			const request = this._canvas.requestPointerLock();
			if (request) void request.then(() => this.Changed(), this.Failed);
		} catch { this.Failed(); }
	}
	public End(): void {
		this._wanted = false; this._locked = false;
		if (this.Locked) this._document?.exitPointerLock();
	}
	private readonly Changed = (): void => {
		if (this.Locked) {
			this._pending = false;
			// Mouse-up, blur or disposal may precede an asynchronous lock grant.
			if (!this._wanted || this._disposed) this._document?.exitPointerLock();
			else this._locked = true;
			if (this._disposed) this.UnlistenInternal();
		} else if (this._locked) {
			this._locked = false; this._wanted = false; this._lost();
		}
	};
	private readonly Failed = (): void => {
		this._pending = false; this._wanted = false;
		if (this._disposed) this.UnlistenInternal();
	};
	private UnlistenInternal(): void {
		this._document?.removeEventListener("pointerlockchange", this.Changed);
		this._document?.removeEventListener("pointerlockerror", this.Failed);
	}
	public Dispose(): void {
		this._disposed = true; this.End();
		if (!this._pending) this.UnlistenInternal();
	}
}

/** @deprecated Use CSFlyCursorCapture. */
export { CSFlyCursorCapture as FlyCursorCapture };
