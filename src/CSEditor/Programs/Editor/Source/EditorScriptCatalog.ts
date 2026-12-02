// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameScriptCatalogSnapshot, FScriptCatalogEntry, FScriptCatalogSnapshot,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";

export interface IEditorScriptCatalogHost {
	ReadGameScriptCatalog?(file: string): Promise<FGameScriptCatalogSnapshot | null>;
}

/** Polls the owned server's last-good metadata without reading project source from the editor. */
export class CSEditorScriptCatalog {
	private _version = 0;
	private _timer: ReturnType<typeof setTimeout> | undefined;
	private _file: string | undefined;
	private _server: number | undefined;
	private _applied = 0;
	private _revision = 0;
	private _failureRevision = 0;
	private _bUnavailable = false;
	private _pending: FScriptCatalogSnapshot | undefined;

	public constructor(
		private readonly _apply: (entries: readonly FScriptCatalogEntry[]) => void,
		private readonly _report: (message: string, detail?: string) => void,
		private readonly _canApply: () => boolean = () => true,
	) {}

	public SetProject(file?: string, host?: IEditorScriptCatalogHost): void {
		const bHadProject = this._file !== undefined;
		const version = ++this._version;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this._file = file;
		this._server = undefined;
		this._applied = 0;
		this._revision = 0;
		this._failureRevision = 0;
		this._bUnavailable = false;
		this._pending = undefined;
		if (bHadProject && file) this._apply([]);
		const read = host?.ReadGameScriptCatalog;
		if (file && read) void this.PollInternal(version, () => read.call(host, file));
	}

	public ApplyPending(): void {
		const pending = this._pending;
		if (!pending || !this._canApply()) return;
		this._pending = undefined;
		this._apply(pending.entries);
		this._applied = pending.successful;
	}

	private async PollInternal(
		version: number, read: () => Promise<FGameScriptCatalogSnapshot | null>,
	): Promise<void> {
		try {
			const snapshot = await read();
			if (version !== this._version) return;
			if (!snapshot) {
				if (this._server !== undefined && !this._bUnavailable) {
					this._bUnavailable = true;
					this._report("Project component catalog unavailable", "The project dev server is no longer available.");
				}
				return;
			}
			if (this._server !== snapshot.server) {
				this._server = snapshot.server;
				this._applied = 0;
				this._revision = 0;
				this._failureRevision = 0;
				this._pending = undefined;
			}
			this._bUnavailable = false;
			const status = snapshot.status;
			if (status.revision < this._revision) return;
			this._revision = status.revision;
			if (status.successful > this._applied) {
				this._pending = status;
				this.ApplyPending();
			}
			if (status.state === "failed" && status.revision !== this._failureRevision) {
				this._failureRevision = status.revision;
				this._report("Project component catalog failed", status.error ?? "The compiler did not provide diagnostics.");
			}
		} catch (error) {
			if (version === this._version && !this._bUnavailable) {
				this._bUnavailable = true;
				this._report("Project component catalog unavailable", String(error));
			}
		} finally {
			if (version === this._version) {
				this._timer = setTimeout(() => {
					this._timer = undefined;
					void this.PollInternal(version, read);
				}, 500);
			}
		}
	}
}
