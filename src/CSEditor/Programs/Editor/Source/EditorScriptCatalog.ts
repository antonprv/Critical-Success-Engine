// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameScriptCatalogSnapshot,
	FManagedComponentCatalogSnapshot,
	FManagedComponentDeclaration,
	FScriptCatalogEntry,
	FScriptCatalogSnapshot,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import type { FQuasarOptions } from "@cse/ui";
import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";

import type { IEditorCompileStatusHost } from "./EditorCompileStatus";

export interface IEditorScriptCatalogHost extends IEditorCompileStatusHost {
	ReadGameScriptCatalog?(file: string): Promise<FGameScriptCatalogSnapshot | null>;
}

interface FAppliedRevision {
	applied: boolean;
	statusRevision?: number;
	managedRevision?: number;
}

/** Polls the owned server's last-good metadata without reading project source from the editor. */
export class CSEditorScriptCatalog {
	private _version = 0;
	private _pollId = 0;
	private _read: (() => Promise<FGameScriptCatalogSnapshot | null>) | undefined;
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
	private _entries: readonly FScriptCatalogEntry[] = [];

	private _managedApplied = 0;
	private _managedRevision = 0;
	private _managedFailureRevision = 0;
	private _pendingManaged: FManagedComponentCatalogSnapshot | undefined;
	private _bManagedCompiling = false;
	private _bOwnManagedCompileNotices = true;
	private _bManagedObserved = false;
	private _managedSuccessful = 0;
	private _managedEntries: readonly FManagedComponentDeclaration[] = [];

	private _dismiss: (() => void) | undefined;
	private _notificationVersion = 0;
	private _managedDismiss: (() => void) | undefined;
	private _managedNotificationVersion = 0;
	private _appliedDismiss: (() => void) | undefined;
	private _appliedNotificationVersion = 0;

	public constructor(
		private readonly _apply: (
			entries: readonly FScriptCatalogEntry[],
			managed?: readonly FManagedComponentDeclaration[],
		) => void,
		private readonly _report: (message: string, detail: string) => void,
		private readonly _canApply: () => boolean = () => true,
		private readonly _notify?: (options: FQuasarOptions) => Promise<() => void>,
	) {}

	public SetProject(file?: string, host?: IEditorScriptCatalogHost): void {
		const bHadProject = this._file !== undefined;
		const version = ++this._version;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this.DismissAllInternal();
		this._file = file;
		// The dedicated compiler endpoint owns C# notices when available.
		// Catalog-only hosts still receive managed compilation diagnostics.
		this._bOwnManagedCompileNotices = !host?.ReadGameCompileStatus;
		this._server = undefined;
		this._applied = 0;
		this._revision = 0;
		this._failureRevision = 0;
		this._bUnavailable = false;
		this._pending = undefined;
		this._bCompiling = false;
		this._bObserved = false;
		this._successful = 0;
		this._entries = [];
		this._managedApplied = 0;
		this._managedRevision = 0;
		this._managedFailureRevision = 0;
		this._pendingManaged = undefined;
		this._bManagedCompiling = false;
		this._bManagedObserved = false;
		this._managedSuccessful = 0;
		this._managedEntries = [];
		if (bHadProject && file) this._apply([]);
		const read = host?.ReadGameScriptCatalog;
		this._read = file && read ? () => read.call(host, file) : undefined;
		if (this._read) void this.PollInternal(version, this._read);
	}

	/** Applies both last-good catalogs together, but only when structural edits are safe. */
	public ApplyPending(): void {
		const bWasObserved = this._bObserved || this._bManagedObserved;
		const result = this.ApplyPendingInternal();
		if (result.applied && bWasObserved) {
			this.PublishAppliedInternal(this._version, result);
		}
	}

	/** Refreshes the prepared catalog while the preview is starting, before its document opens. */
	public async RefreshForPlay(signal: AbortSignal): Promise<void> {
		if (!this._read || signal.aborted) return;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		await this.PollInternal(this._version, this._read, signal);
	}

	private ApplyPendingInternal(beforePlay = false): FAppliedRevision {
		const pending = this._pending;
		const pendingManaged = this._pendingManaged;
		if ((!pending && !pendingManaged) || (!beforePlay && !this._canApply())) return { applied: false };

		const entries = pending?.entries ?? this._entries;
		const managed = pendingManaged
			? pendingManaged.catalog?.Components ?? []
			: this._managedEntries;
		if (pendingManaged || this._managedEntries.length > 0) this._apply(entries, managed);
		else this._apply(entries);

		this._entries = entries;
		this._managedEntries = managed;
		if (pending) {
			this._pending = undefined;
			this._applied = pending.successful;
		}
		if (pendingManaged) {
			this._pendingManaged = undefined;
			this._managedApplied = pendingManaged.successful;
		}
		return {
			applied: true,
			...(pending ? { statusRevision: pending.successful } : {}),
			...(pendingManaged && pendingManaged.state !== "absent"
				? { managedRevision: pendingManaged.successful } : {}),
		};
	}

	private DismissInternal(): void {
		this._notificationVersion++;
		this._dismiss?.();
		this._dismiss = undefined;
	}

	private DismissManagedInternal(): void {
		this._managedNotificationVersion++;
		this._managedDismiss?.();
		this._managedDismiss = undefined;
	}

	private DismissAppliedInternal(): void {
		this._appliedNotificationVersion++;
		this._appliedDismiss?.();
		this._appliedDismiss = undefined;
	}

	private DismissAllInternal(): void {
		this.DismissInternal();
		this.DismissManagedInternal();
		this.DismissAppliedInternal();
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

	private PublishManagedInternal(
		version: number, options: Record<string, FJsonValue> & { message: string; },
		detail?: string,
	): void {
		if (!this._bOwnManagedCompileNotices) return;
		this.DismissManagedInternal();
		const notificationVersion = this._managedNotificationVersion;
		if (detail) this._report(options.message, detail);
		if (!this._notify) return;
		void Promise.resolve().then(() => this._notify!({
			...options, position: "bottom-right", group: false, html: false,
		})).then(dismiss => {
			if (version === this._version
				&& notificationVersion === this._managedNotificationVersion) {
				this._managedDismiss = dismiss;
			} else dismiss();
		}).catch(error => {
			if (version === this._version) {
				this._report("Could not show C# compilation notification", String(error));
			}
		});
	}

	private PublishAppliedInternal(version: number, result: FAppliedRevision): void {
		const revisions: string[] = [];
		if (result.statusRevision !== undefined) revisions.push("TS/JS r" + result.statusRevision);
		if (result.managedRevision !== undefined) revisions.push("C# r" + result.managedRevision);
		if (revisions.length === 0) return;
		this.DismissAppliedInternal();
		const notificationVersion = this._appliedNotificationVersion;
		if (!this._notify) return;
		void Promise.resolve().then(() => this._notify!({
			message: "Project component catalog applied",
			caption: revisions.join(" · "),
			type: "positive",
			timeout: 3000,
			position: "bottom-right",
			group: false,
			html: false,
		})).then(dismiss => {
			if (version === this._version
				&& notificationVersion === this._appliedNotificationVersion) {
				this._appliedDismiss = dismiss;
			} else dismiss();
		}).catch(error => {
			if (version === this._version) {
				this._report("Could not show component catalog notification", String(error));
			}
		});
	}

	private async PollInternal(
		version: number, read: () => Promise<FGameScriptCatalogSnapshot | null>, playSignal?: AbortSignal,
	): Promise<void> {
		const pollId = ++this._pollId;
		const isCurrent = () => version === this._version && pollId === this._pollId;
		try {
			const snapshot = await read();
			if (!isCurrent() || playSignal?.aborted) return;
			if (!snapshot) {
				if (this._server !== undefined && !this._bUnavailable) {
					this._bUnavailable = true;
					this._bCompiling = false;
					this._bManagedCompiling = false;
					this.DismissAllInternal();
					this._report("Project component catalog unavailable", "The project dev server is no longer available.");
				}
				return;
			}

			if (this._server !== snapshot.server) {
				const bHadServer = this._server !== undefined;
				this.DismissAllInternal();
				this._server = snapshot.server;
				this._applied = 0;
				this._revision = 0;
				this._failureRevision = 0;
				this._pending = undefined;
				this._bCompiling = false;
				this._bObserved = false;
				this._successful = 0;
				this._entries = [];
				this._managedApplied = 0;
				this._managedRevision = 0;
				this._managedFailureRevision = 0;
				this._pendingManaged = undefined;
				this._bManagedCompiling = false;
				this._bManagedObserved = false;
				this._managedSuccessful = 0;
				this._managedEntries = [];
				if (bHadServer) this._apply([]);
			}
			this._bUnavailable = false;

			const bWasObserved = this._bObserved || this._bManagedObserved;
			const status = snapshot.status;
			const bStatusCurrent = status.revision >= this._revision;
			const previousSuccessful = this._successful;
			const bHadStatus = this._bObserved;
			if (bStatusCurrent) {
				this._revision = status.revision;
				if (status.successful > this._applied) this._pending = status;
			}

			const managed = snapshot.managed;
			const bManagedReset = managed.state === "absent" && this._managedEntries.length > 0;
			const bManagedCurrent = managed.revision >= this._managedRevision || bManagedReset;
			const previousManagedSuccessful = this._managedSuccessful;
			const bHadManaged = this._bManagedObserved;
			if (bManagedCurrent) {
				this._managedRevision = managed.revision;
				if (managed.successful > this._managedApplied || bManagedReset) {
					this._pendingManaged = managed;
				}
			}

			const applied = this.ApplyPendingInternal(playSignal !== undefined);

			if (bStatusCurrent) {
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
						if (bHadStatus && status.successful > previousSuccessful) {
							const message = "TS/JS scripts compiled";
							if (this._failureRevision > previousSuccessful) this._report(message, "");
							this.PublishInternal(version, {
								message, type: "positive", timeout: 3000,
								...(!playSignal && !this._canApply() ? { caption: "Component changes will apply after Stop." } : {}),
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
			}

			if (bManagedCurrent) {
				switch (managed.state) {
					case "absent":
						if (this._bManagedCompiling) this.DismissManagedInternal();
						this._bManagedCompiling = false;
						break;
					case "building":
						if (!this._bManagedCompiling) {
							this._bManagedCompiling = true;
							this.PublishManagedInternal(version, {
								message: "Compiling C# scripts…", spinner: true, timeout: 0,
							});
						}
						break;
					case "ready": {
						// A validated ready revision always completes an observed build
						// with a new successful revision.
						this._bManagedCompiling = false;
						if (bHadManaged && managed.successful > previousManagedSuccessful) {
							this.PublishManagedInternal(version, {
								message: "C# scripts compiled", type: "positive", timeout: 3000,
								...(!playSignal && !this._canApply() ? { caption: "Component changes will apply after Stop." } : {}),
							});
						}
						break;
					}
					case "failed":
						this._bManagedCompiling = false;
						if (managed.revision !== this._managedFailureRevision) {
							this._managedFailureRevision = managed.revision;
							this.PublishManagedInternal(version, {
								message: "C# compilation failed",
								caption: "Open Console for details.",
								type: "negative", timeout: 0,
								actions: [{ label: "Dismiss", color: "white" }],
							}, managed.error ?? "The compiler did not provide diagnostics.");
						}
						break;
				}
				this._bManagedObserved = true;
				this._managedSuccessful = managed.successful;
			}

			if (applied.applied && bWasObserved) this.PublishAppliedInternal(version, applied);
		} catch (error) {
			if (isCurrent() && !playSignal?.aborted && !this._bUnavailable) {
				this._bUnavailable = true;
				this._bCompiling = false;
				this._bManagedCompiling = false;
				this.DismissAllInternal();
				this._report("Project component catalog unavailable", String(error));
			}
		} finally {
			if (isCurrent()) {
				this._timer = setTimeout(() => {
					this._timer = undefined;
					void this.PollInternal(version, read);
				}, 500);
			}
		}
	}
}
