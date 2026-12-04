// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameModuleReadinessSnapshot,
} from "@cse/core/Engine/Projects/ProjectModuleReadiness";
import type { FQuasarOptions } from "@cse/ui";
import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";

export interface IEditorModuleReadinessHost {
	ReadGameModuleReadiness?(
		file: string,
	): Promise<FGameModuleReadinessSnapshot | null>;
	RetryGameModulePreparation?(
		file: string,
	): Promise<FGameModuleReadinessSnapshot | null>;
}

interface FReadinessWaiter {
	Resolve(): void;
	Reject(error: Error): void;
}

type TNotify = (
	options: FQuasarOptions,
) => Promise<() => void>;

/** Observes module preparation independently of HTTP and managed compilation readiness. */
export class CSEditorModuleReadiness {
	private _version = 0;
	private _pollVersion = 0;
	private _timer: ReturnType<typeof setTimeout> | undefined;
	private _read: ((file: string) => Promise<FGameModuleReadinessSnapshot | null>) | undefined;
	private _retry: ((file: string) => Promise<FGameModuleReadinessSnapshot | null>) | undefined;
	private _file: string | undefined;
	private _last: FGameModuleReadinessSnapshot | null = null;
	private _unavailable = false;
	private _dismiss: (() => void) | undefined;
	private _notificationVersion = 0;
	private readonly _waiters = new Set<FReadinessWaiter>();

	public constructor(
		private readonly _notify: TNotify,
		private readonly _report: (message: string, detail?: string) => void,
	) {}

	public get NeedsRetry(): boolean {
		return this._last?.status.state === "failed" || this._unavailable;
	}

	public SetProject(file?: string, host?: IEditorModuleReadinessHost): void {
		const version = ++this._version;
		const pollVersion = ++this._pollVersion;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this._last = null;
		this._unavailable = false;
		this._file = typeof file === "string" && file.length > 0 ? file : undefined;
		const read = host?.ReadGameModuleReadiness;
		const retry = host?.RetryGameModulePreparation;
		this._read = this._file && read ? (path) => read.call(host, path) : undefined;
		this._retry = this._file && retry ? (path) => retry.call(host, path) : undefined;
		this.DismissInternal();
		this.RejectWaitersInternal(new Error("The project changed while waiting for game modules."));
		if (this._file && this._read) {
			void this.PollInternal(this._read, this._file, version, pollVersion);
		}
	}

	public async Retry(signal?: AbortSignal): Promise<void> {
		const retry = this._retry;
		if (!this.NeedsRetry || !retry) {
			throw new Error("Game module preparation cannot be retried in this state.");
		}
		// NeedsRetry can only be set by a status read for the current project.
		const read = this._read!;
		const file = this._file!;
		if (signal?.aborted) {
			throw new Error("Game module preparation was cancelled.");
		}
		const version = this._version;
		const pollVersion = ++this._pollVersion;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		let snapshot = await retry(file);
		if (version !== this._version || signal?.aborted) {
			throw new Error("Game module preparation was cancelled.");
		}
		// Another editor window may already have won the retry race. A 409
		// means "join its current preparation", not that this Play must fail.
		if (!snapshot) snapshot = await read(file);
		if (version !== this._version || signal?.aborted) {
			throw new Error("Game module preparation was cancelled.");
		}
		if (!snapshot || snapshot.status.state === "failed") {
			throw new Error(
				snapshot?.status.state === "failed"
					? snapshot.status.error
					: "The game server did not accept a module preparation retry.",
			);
		}
		this.ObserveInternal(snapshot, version);
		void this.PollInternal(read, file, version, pollVersion);
	}

	public async WaitUntilReady(
		signal?: AbortSignal,
		timeoutMs = 60000,
	): Promise<void> {
		const read = this._read;
		if (!read) {
			throw new Error("Game module readiness is not available in this host.");
		}
		const file = this._file!;
		if (signal?.aborted) {
			throw new Error("Game module preparation was cancelled.");
		}
		const version = this._version;
		const pollVersion = ++this._pollVersion;
		const deadline = performance.now() + timeoutMs;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;

		let snapshot: FGameModuleReadinessSnapshot | null;
		try {
			snapshot = await read(file);
		}
		catch (error) {
			if (version !== this._version || signal?.aborted) {
				if (version === this._version) {
					void this.PollInternal(read, file, version, pollVersion);
				}
				throw new Error("Game module preparation was cancelled.");
			}
			this.UnavailableInternal(version, String(error));
			throw error;
		}
		if (version !== this._version || signal?.aborted) {
			if (version === this._version) {
				void this.PollInternal(read, file, version, pollVersion);
			}
			throw new Error("Game module preparation was cancelled.");
		}
		if (!snapshot) {
			const error = new Error("The game dev server is no longer available.");
			this.UnavailableInternal(version, error.message);
			throw error;
		}

		this.ObserveInternal(snapshot, version);
		void this.PollInternal(read, file, version, pollVersion);
		if (this._last?.status.state === "ready") return;
		if (this._last?.status.state === "failed") {
			throw new Error(this._last.status.error);
		}

		return new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				waiter.Reject(new Error(
					"Game modules did not become ready in "
						+ String(timeoutMs / 1000) + " seconds.",
				));
			}, Math.max(0, deadline - performance.now()));
			const cleanup = (): void => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
				this._waiters.delete(waiter);
			};
			const waiter: FReadinessWaiter = {
				Resolve: () => { cleanup(); resolve(); },
				Reject: error => { cleanup(); reject(error); },
			};
			const abort = (): void => {
				waiter.Reject(new Error("Game module preparation was cancelled."));
			};
			this._waiters.add(waiter);
			signal?.addEventListener("abort", abort, { once: true });
		});
	}

	private RejectWaitersInternal(error: Error): void {
		for (const waiter of [...this._waiters]) waiter.Reject(error);
	}

	private ResolveWaitersInternal(): void {
		for (const waiter of [...this._waiters]) waiter.Resolve();
	}

	private DismissInternal(): void {
		this._notificationVersion++;
		this._dismiss?.();
		this._dismiss = undefined;
	}

	private async PollInternal(
		read: (file: string) => Promise<FGameModuleReadinessSnapshot | null>,
		file: string,
		version: number,
		pollVersion: number,
	): Promise<void> {
		try {
			const snapshot = await read(file);
			if (version !== this._version || pollVersion !== this._pollVersion) return;
			if (snapshot) this.ObserveInternal(snapshot, version);
			else if (this._last) {
				this.UnavailableInternal(
					version, "The game dev server is no longer available.",
				);
			}
		}
		catch (error) {
			if (version === this._version && pollVersion === this._pollVersion) {
				this.UnavailableInternal(version, String(error));
			}
		}
		finally {
			if (version === this._version && pollVersion === this._pollVersion) {
				this._timer = setTimeout(() => {
					this._timer = undefined;
					void this.PollInternal(read, file, version, pollVersion);
				}, 500);
			}
		}
	}

	private UnavailableInternal(version: number, detail: string): void {
		if (this._unavailable) return;
		this._unavailable = true;
		this.RejectWaitersInternal(new Error(detail));
		void this.PublishInternal(version, {
			message: "Module readiness unavailable",
			type: "warning",
			timeout: 0,
			caption: "Open Console for details.",
			actions: [{ label: "Dismiss", color: "white" }],
		}, detail);
	}

	private ObserveInternal(
		snapshot: FGameModuleReadinessSnapshot,
		version: number,
	): void {
		const previous = this._last;
		if (previous && snapshot.server < previous.server) return;
		const sameServer = previous?.server === snapshot.server;
		const recovered = this._unavailable;
		this._unavailable = false;
		this._last = snapshot;

		switch (snapshot.status.state) {
			case "preparing":
				if (!sameServer || previous.status.state !== "preparing") {
					void this.PublishInternal(version, {
						message: "Preparing game modules…", spinner: true, timeout: 0,
					});
				}
				break;
			case "ready":
				if (sameServer && previous.status.state === "preparing") {
					void this.PublishInternal(version, {
						message: "Game modules ready", type: "positive", timeout: 3000,
					});
				}
				else if (
					recovered || !sameServer
					|| previous?.status.state === "failed"
				) this.DismissInternal();
				this.ResolveWaitersInternal();
				break;
			case "failed":
				if (!sameServer || previous.status.state !== "failed") {
					void this.PublishInternal(version, {
						message: "Game module preparation failed",
						caption: "Open Console for details.",
						type: "negative",
						timeout: 0,
						actions: [{ label: "Dismiss", color: "white" }],
					}, snapshot.status.error);
				}
				this.RejectWaitersInternal(new Error(snapshot.status.error));
				break;
		}
	}

	private async PublishInternal(
		version: number,
		options: Record<string, FJsonValue> & { message: string; },
		detail?: string,
	): Promise<void> {
		this.DismissInternal();
		const notificationVersion = this._notificationVersion;
		this._report(options.message, detail);
		try {
			const dismiss = await this._notify({
				...options, position: "bottom-right", group: false, html: false,
			});
			if (version === this._version && notificationVersion === this._notificationVersion) {
				this._dismiss = dismiss;
			} else dismiss();
		}
		catch (error) {
			if (version === this._version && notificationVersion === this._notificationVersion) {
				this._report("Could not show module readiness notification", String(error));
			}
		}
	}
}
