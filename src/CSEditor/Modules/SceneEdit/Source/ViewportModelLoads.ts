// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Keeps asynchronous model loads bound to the current entity and pose. */
export class CSViewportModelLoads<T, P> {
	private readonly _entries = new Map<number, { Url: string; Pose: P; Model?: T; }>();
	private _closed = false;

	public constructor(
		private readonly _load: (url: string) => Promise<T>,
		private readonly _show: (id: number, model: T, pose: P) => void,
		private readonly _remove: (id: number) => void,
		private readonly _release: (model: T) => void,
		private readonly _failed: (id: number, error: unknown) => void,
	) {}

	public Update(id: number, url: string, pose: P): void {
		if (this._closed) return;
		const previous = this._entries.get(id);
		if (previous?.Url === url) { previous.Pose = pose; return; }
		if (previous) this.Remove(id);
		const entry: { Url: string; Pose: P; Model?: T; } = { Url: url, Pose: pose };
		this._entries.set(id, entry);
		void this._load(url).then((model) => {
			if (this._closed || this._entries.get(id) !== entry) { this._release(model); return; }
			entry.Model = model;
			this._show(id, model, entry.Pose);
		}, (error: unknown) => {
			if (this._closed || this._entries.get(id) !== entry) return;
			this._entries.delete(id);
			this._failed(id, error);
		});
	}

	public Remove(id: number): void {
		const entry = this._entries.get(id);
		if (!entry) return;
		this._entries.delete(id);
		if (entry.Model !== undefined) { this._remove(id); this._release(entry.Model); }
	}

	public Dispose(): void {
		if (this._closed) return;
		this._closed = true;
		for (const id of [...this._entries.keys()]) this.Remove(id);
	}
}

/** @deprecated Use CSViewportModelLoads. */
export { CSViewportModelLoads as ViewportModelLoads };
