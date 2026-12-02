// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FGameCompileSnapshot } from "@cse/core/Engine/Projects/ProjectCompileStatus";
import type { FQuasarOptions } from "@cse/ui";
import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";

export interface IEditorCompileStatusHost {
	ReadGameCompileStatus?(file: string): Promise<FGameCompileSnapshot | null>;
}

/** Observes the project's existing server, not its game session. One read and one notice at a time. */
export class CSEditorCompileStatus {
	private _version = 0;
	private _timer: ReturnType<typeof setTimeout> | undefined;
	private _last: FGameCompileSnapshot | null = null;
	private _unavailable = false;
	private _dismiss: (() => void) | undefined;

	public constructor(
		private readonly _notify: (options: FQuasarOptions) => Promise<() => void>,
		private readonly _report: (message: string, detail?: string) => void,
	) {}

	public SetProject(file?: string, host?: IEditorCompileStatusHost): void {
		const version = ++this._version;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this._last = null;
		this._unavailable = false;
		this.DismissInternal();
		const read = host?.ReadGameCompileStatus;
		if (file && read) void this.PollInternal(() => read.call(host, file), version);
	}

	private DismissInternal(): void {
		this._dismiss?.();
		this._dismiss = undefined;
	}

	private async PollInternal(read: () => Promise<FGameCompileSnapshot | null>, version: number): Promise<void> {
		try {
			let snapshot: FGameCompileSnapshot | null;
			try { snapshot = await read(); }
			catch (error) {
				if (version === this._version) await this.UnavailableInternal(version, String(error));
				return;
			}
			if (version !== this._version) return;
			if (snapshot) await this.ObserveInternal(snapshot, version);
			else if (this._last) await this.UnavailableInternal(version, "The project server is no longer available.");
		} finally {
			if (version === this._version) {
				this._timer = setTimeout(() => {
					this._timer = undefined;
					void this.PollInternal(read, version);
				}, 500);
			}
		}
	}

	private async UnavailableInternal(version: number, detail: string): Promise<void> {
		if (this._unavailable) return;
		this._unavailable = true;
		await this.PublishInternal(version, {
			message: "Compilation status unavailable", type: "warning", timeout: 0,
			caption: "Open Console for details.", actions: [{ label: "Dismiss", color: "white" }],
		}, detail);
	}

	private async ObserveInternal(snapshot: FGameCompileSnapshot, version: number): Promise<void> {
		const previous = this._last;
		const sameServer = previous?.server === snapshot.server;
		const current = snapshot.status;
		if (previous && sameServer && current.revision < previous.status.revision) return;
		const recovered = this._unavailable;
		this._unavailable = false;
		this._last = snapshot;
		const sameState = sameServer && previous.status.state === current.state;
		if (!recovered && sameState && (current.state === "building" || previous.status.revision === current.revision)) return;

		switch (current.state) {
			case "absent":
				this.DismissInternal();
				break;
			case "building":
				await this.PublishInternal(version, { message: "Compiling C# scripts…", spinner: true, timeout: 0 });
				break;
			case "ready":
				if (sameServer && (!sameState || previous.status.successful !== current.successful)) {
					await this.PublishInternal(version, { message: "C# scripts compiled", type: "positive", timeout: 3000 });
				} else this.DismissInternal(); // Already compiled when the editor opened.
				break;
			case "failed":
				await this.PublishInternal(version, {
					message: "C# compilation failed", caption: "Open Console for details.", type: "negative", timeout: 0,
					actions: [{ label: "Dismiss", color: "white" }],
				}, current.error ?? "The compiler did not provide diagnostics.");
				break;
			case "cancelled":
				await this.PublishInternal(version, { message: "C# compilation cancelled", type: "warning", timeout: 3000 });
				break;
		}
	}

	private async PublishInternal(
		version: number, options: Record<string, FJsonValue> & { message: string; }, detail?: string,
	): Promise<void> {
		this.DismissInternal();
		this._report(options.message, detail);
		try {
			const dismiss = await this._notify({ ...options, position: "bottom-right", group: false, html: false });
			if (version === this._version) this._dismiss = dismiss;
			else dismiss();
		} catch (error) {
			if (version === this._version) this._report("Could not show compilation notification", String(error));
		}
	}
}
