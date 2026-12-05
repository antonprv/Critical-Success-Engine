// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { SpawnProjectProcess } from "./ProjectToolchain";
import { get } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { basename, dirname, resolve } from "node:path";
import { StopDevProcess } from "./Processes";
import { WriteProjectLog, type FProjectLogRecord } from "../../../../Core/BuildTools/ProjectLogFile.ts";

/** What starts the editor's Vite. Tests pass a fake; the app uses Node's spawn. */
export type IEditorSpawn = (command: string, args: readonly string[], options: {
	cwd: string;
	env: NodeJS.ProcessEnv;
	stdio: "ignore";
	shell: boolean;
	detached: boolean;
	windowsHide: boolean;
}) => ChildProcess;

export interface FEditorHostOptions {
	/** `src/CSEditor/Programs/Editor`. */
	Directory: string;
	/** Shows the editor once its page answers. */
	Open(url: string, onClosed: () => void): void;
	/** A dev server that is already running (CSE_EDITOR_URL). The project is whichever that server was started with. */
	PresetUrl?: string | undefined;
	/** Prepares the game server concurrently with the editor; failure must not block editing. */
	PrepareGame?: ((file: string) => Promise<unknown>) | undefined;
	ReleaseGame?: ((file: string) => void) | undefined;
	ReportGamePreparationError?: ((file: string, error: unknown) => void) | undefined;
	Spawn?: IEditorSpawn | undefined;
	Port?: (() => Promise<number>) | undefined;
	Responds?: ((url: string) => Promise<boolean>) | undefined;
	Attempts?: number | undefined;
	IntervalMs?: number | undefined;
}

interface FEditorProjectSlot {
	Descriptor: string;
	Child: ChildProcess | null;
	Ready: Promise<string>;
	Url: string | null;
	Windows: number;
	Pending: number;
	bCancelled: boolean;
	Log: FProjectLogRecord[];
	LogSequence: number;
}

/** Each project owns its editor server and its game-server lease. */
export class CSEditorHost {
	private readonly _projects = new Map<string, FEditorProjectSlot>();
	private _disposed = false;

	public constructor(private readonly _options: FEditorHostOptions) {}

	public async Open(file: string): Promise<void> {
		if (this._disposed) throw new Error("The editor host is closed");
		if (this._options.PresetUrl) {
			this._options.Open(this._options.PresetUrl, () => undefined);
			return;
		}
		const descriptor = resolve(file);
		const key = process.platform === "win32" ? descriptor.toLowerCase() : descriptor;
		let slot = this._projects.get(key);
		if (slot?.Child && slot.Child.exitCode !== null) {
			this.StopInternal(key, slot);
			slot = undefined;
		}
		if (!slot) {
			const created: FEditorProjectSlot = {
				Descriptor: descriptor, Child: null, Windows: 0, Pending: 0, bCancelled: false, Url: null,
				Log: [], LogSequence: 0,
				Ready: Promise.resolve().then(() => this.LaunchInternal(created)),
			};
			this._projects.set(key, created);
			slot = created;
		}
		slot.Pending++;
		this.PrepareGameInternal(slot);
		try {
			const url = await slot.Ready;
			this.CheckOpenInternal(slot);
			slot.Url = url;
			this.OpenWindowInternal(key, slot, url);
			this.RecordInternal(slot, "Info", "Editor window opened");
		} catch (error) {
			if (!slot.bCancelled) this.RecordInternal(slot, "Error", `Editor open failed: ${ErrorMessage(error)}`);
			throw error;
		} finally {
			slot.Pending--;
			this.ReleaseIdleInternal(key, slot);
		}
	}

	/** Only an active project editor page can read that project's build diagnostics. */
	public OwnsPage(file: string, page: string): boolean {
		const descriptor = resolve(file);
		const key = process.platform === "win32" ? descriptor.toLowerCase() : descriptor;
		const slot = this._projects.get(key);
		return !!slot && slot.Windows > 0 && slot.Child?.exitCode === null && slot.Url === page;
	}

	public Dispose(): void {
		this._disposed = true;
		for (const [key, slot] of this._projects) this.StopInternal(key, slot);
	}

	private CheckOpenInternal(slot: FEditorProjectSlot): void {
		if (this._disposed || slot.bCancelled) throw new Error("The editor host is closed");
	}

	private PrepareGameInternal(slot: FEditorProjectSlot): void {
		const prepare = this._options.PrepareGame;
		if (prepare) void Promise.resolve().then(() => {
			return slot.bCancelled ? undefined : prepare(slot.Descriptor);
		}).catch(error => {
			if (!slot.bCancelled) {
				this.RecordInternal(slot, "Warning", `Game preparation failed: ${ErrorMessage(error)}`);
				this._options.ReportGamePreparationError?.(slot.Descriptor, error);
			}
		});
	}

	private OpenWindowInternal(key: string, slot: FEditorProjectSlot, url: string): void {
		let closed = false;
		const onClosed = (): void => {
			if (closed || slot.bCancelled) return;
			closed = true;
			slot.Windows--;
			this.ReleaseIdleInternal(key, slot);
		};
		slot.Windows++;
		try { this._options.Open(url, onClosed); }
		catch (error) { onClosed(); throw error; }
	}

	private ReleaseIdleInternal(key: string, slot: FEditorProjectSlot): void {
		if (slot.Windows === 0 && slot.Pending === 0) this.StopInternal(key, slot);
	}

	private async LaunchInternal(slot: FEditorProjectSlot): Promise<string> {
		this.CheckOpenInternal(slot);
		this.RecordInternal(slot, "Info", "Editor server starting");
		const port = await (this._options.Port ?? EditorFreePort)();
		this.CheckOpenInternal(slot);
		const url = `http://127.0.0.1:${port}/`;
		let failure: string | null = null;
		const child = (this._options.Spawn ?? SpawnProjectProcess)("pnpm", ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
			cwd: this._options.Directory,
			env: { ...process.env, CSE_EDITOR_PROJECT: dirname(slot.Descriptor), CSE_EDITOR_DESCRIPTOR: basename(slot.Descriptor), CSE_EDITOR_BROWSER_TEST: "0", PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "warn" },
			stdio: "ignore",
			shell: process.platform === "win32",
			detached: process.platform !== "win32",
			windowsHide: true,
		});
		slot.Child = child;
		child.once("error", (error: Error) => { failure = error.message; });
		child.once("exit", (code) => { failure ??= `the editor exited with code ${code}`; });
		const attempts = this._options.Attempts ?? 120;
		const interval = this._options.IntervalMs ?? 500;
		const responds = this._options.Responds ?? EditorPageResponds;
		for (let attempt = 0; attempt < attempts; attempt++) {
			if (failure !== null) {
				throw new Error(`The editor did not start: ${failure}`);
			}
			const ready = await responds(url);
			if (slot.bCancelled || failure !== null) {
				throw new Error(`The editor did not start: ${failure ?? "the editor host is closed"}`);
			}
			if (ready) return url;
			await Delay(interval);
		}
		throw new Error(`The editor did not answer in ${(attempts * interval) / 1000} seconds`);
	}

	private StopInternal(key: string, slot: FEditorProjectSlot): void {
		if (slot.bCancelled) return;
		slot.bCancelled = true;
		// A replaced slot was already cancelled before its successor was inserted.
		this._projects.delete(key);
		if (slot.Child) this.RecordInternal(slot, "Info", "Editor server stopping");
		this._options.ReleaseGame?.(slot.Descriptor);
		if (slot.Child && slot.Child.exitCode === null) StopDevProcess(slot.Child);
	}

	private RecordInternal(slot: FEditorProjectSlot, severity: FProjectLogRecord["Severity"], message: string): void {
		if (!existsSync(slot.Descriptor)) return;
		slot.Log.push({
			Sequence: ++slot.LogSequence, Time: new Date().toISOString(), Severity: severity,
			Category: "EditorHost", Message: message.slice(0, 4096), Project: slot.Descriptor,
		});
		if (slot.Log.length > 256) slot.Log.shift();
		try {
			WriteProjectLog(dirname(slot.Descriptor), "Editor", slot.Log);
		} catch (error) {
			console.warn("Could not write the editor project log", slot.Descriptor, error);
		}
	}
}

function ErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "Unknown error";
}

/** A free TCP port on this machine. */
export function EditorFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => resolve(port));
		});
	});
}

/** Whether a page answers successfully or redirects. Errors, a dead port and a silent server are not ready. */
export function EditorPageResponds(url: string, timeoutMs = 1000): Promise<boolean> {
	return new Promise((resolvePromise) => {
		let done = false;
		const finish = (value: boolean): void => {
			if (done) return;
			done = true;
			resolvePromise(value);
		};
		const request = get(url, (response) => {
			response.resume();
			finish(response.statusCode! >= 200 && response.statusCode! < 400);
		});
		request.once("error", () => finish(false));
		request.setTimeout(timeoutMs, () => { request.destroy(); finish(false); });
	});
}

const Delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** @deprecated Use CSEditorHost. */
export { CSEditorHost as EditorHost };

/** @deprecated Use FEditorHostOptions. */
export type { FEditorHostOptions as EditorHostOptions };

/** @deprecated Use IEditorSpawn. */
export type { IEditorSpawn as EditorSpawn };
