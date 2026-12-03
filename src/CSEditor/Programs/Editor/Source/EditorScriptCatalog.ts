// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameScriptCatalogSnapshot, FScriptCatalogEntry, FScriptCatalogSnapshot,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import type { FQuasarOptions } from "@cse/ui";
import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";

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
	private _bCompiling = false;
	private _bObserved = false;
	private _successful = 0;
	private _dismiss: (() => void) | undefined;
	private _notificationVersion = 0;

	public constructor(
		private readonly _apply: (entries: readonly FScriptCatalogEntry[]) => void,
		private readonly _report: (message: string, detail?: string) => void,
		private readonly _canApply: () => boolean = () => true,
		private readonly _notify?: (options: FQuasarOptions) => Promise<() => void>,
	) {}

	public SetProject(file?: string, host?: IEditorScriptCatalogHost): void {
		const bHadProject = this._file !== undefined;
		const version = ++this._version;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this.DismissInternal();
		this._file = file;
		this._server = undefined;
		this._applied = 0;
		this._revision = 0;
		this._failureRevision = 0;
		this._bUnavailable = false;
		this._pending = undefined;
		this._bCompiling = false;
		this._bObserved = false;
		this._successful = 0;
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

	private DismissInternal(): void {
		this._notificationVersion++;
		this._dismiss?.();
		this._dismiss = undefined;
	}

	private PublishInternal(
		version: number, options: Record<string, FJsonValue> & { message: string; },
		detail?: string,
	): void {
		this.DismissInternal();
		const notificationVersion = this._notificationVersion;
		if (detail) this._report(options.message, detail);
		if (!this._notify) return;
		void Promise.resolve().then(() => this._notify!({
			...options, position: "bottom-right", group: false, html: false,
		})).then(dismiss => {
			if (version === this._version
				&& notificationVersion === this._notificationVersion) {
				this._dismiss = dismiss;
			} else dismiss();
		}).catch(error => {
			if (version === this._version) {
				this._report("Could not show TS/JS compilation notification", String(error));
			}
		});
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
					this._bCompiling = false;
					this.DismissInternal();
					this._report("Project component catalog unavailable", "The project dev server is no longer available.");
				}
				return;
			}
			if (this._server !== snapshot.server) {
				this.DismissInternal();
				this._server = snapshot.server;
				this._applied = 0;
				this._revision = 0;
				this._failureRevision = 0;
				this._pending = undefined;
				this._bCompiling = false;
				this._bObserved = false;
				this._successful = 0;
			}
			this._bUnavailable = false;
			const status = snapshot.status;
			if (status.revision < this._revision) return;
			this._revision = status.revision;
			const bHadSnapshot = this._bObserved;
			const previousSuccessful = this._successful;
			if (status.successful > this._applied) {
				this._pending = status;
				this.ApplyPending();
			}
			switch (status.state) {
				case "building":
					if (!this._bCompiling) {
						this._bCompiling = true;
						this.PublishInternal(version, {
							message: "Compiling TS/JS scripts…", spinner: true, timeout: 0,
						});
					}
					break;
				case "ready": {
					const bWasCompiling = this._bCompiling;
					this._bCompiling = false;
					if (bHadSnapshot && status.successful > previousSuccessful) {
						this.PublishInternal(version, {
							message: "TS/JS scripts compiled", type: "positive", timeout: 3000,
						});
					} else if (bWasCompiling) this.DismissInternal();
					break;
				}
				case "failed":
					this._bCompiling = false;
					if (status.revision !== this._failureRevision) {
						this._failureRevision = status.revision;
						this.PublishInternal(version, {
							message: "TS/JS compilation failed",
							caption: "Open Console for details.",
							type: "negative", timeout: 0,
							actions: [{ label: "Dismiss", color: "white" }],
						}, status.error ?? "The compiler did not provide diagnostics.");
					}
					break;
			}
			this._bObserved = true;
			this._successful = status.successful;
		} catch (error) {
			if (version === this._version && !this._bUnavailable) {
				this._bUnavailable = true;
				this._bCompiling = false;
				this.DismissInternal();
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
