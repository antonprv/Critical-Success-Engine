// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChildProcess } from "node:child_process";
import { SpawnProjectProcess } from "./ProjectToolchain";
import { get } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { basename, dirname, resolve } from "node:path";
import { StopDevProcess } from "./Processes";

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

/**
 * Opens a project in the editor. The editor reads CSE_EDITOR_PROJECT (the project folder) when Vite starts,
 * then the app shows that page in its own window. The same project reuses the server; another project starts it again.
 */
export class CSEditorHost {
	private _child: ChildProcess | null = null;
	private _root = "";
	private _url = "";
	private _tail: Promise<void> = Promise.resolve();
	private _disposed = false;
	private _generation = 0;
	private _windows = 0;

	public constructor(private readonly _options: FEditorHostOptions) {}

	public Open(file: string): Promise<void> {
		const run = this._tail.then(() => this.OpenNowInternal(file));
		const settle = (): undefined => undefined;
		this._tail = run.then(settle, settle);
		return run;
	}

	public Dispose(): void {
		this._disposed = true;
		this.StopInternal();
	}

	private async OpenNowInternal(file: string): Promise<void> {
		if (this._disposed) throw new Error("The editor host is closed");
		if (this._options.PresetUrl) {
			this._options.Open(this._options.PresetUrl, () => undefined);
			return;
		}
		const descriptor = resolve(file);
		const root = dirname(descriptor);
		if (this._child && this._child.exitCode === null && this._root === descriptor && this._url !== "") {
			this.PrepareGameInternal(descriptor);
			this.OpenWindowInternal();
			return;
		}
		this.StopInternal();
		this._root = descriptor;
		this.PrepareGameInternal(descriptor);
		try {
			this._url = await this.LaunchInternal(root, basename(descriptor));
			if (this._disposed) throw new Error("The editor host is closed");
			this.OpenWindowInternal();
		} catch (error) {
			this.StopInternal();
			throw error;
		}
	}

	private PrepareGameInternal(descriptor: string): void {
		const prepare = this._options.PrepareGame;
		const generation = this._generation;
		if (prepare) void Promise.resolve().then(() => {
			return this._disposed || this._generation !== generation ? undefined : prepare(descriptor);
		}).catch(error => {
			if (generation === this._generation) this._options.ReportGamePreparationError?.(descriptor, error);
		});
	}

	private OpenWindowInternal(): void {
		const generation = this._generation;
		let closed = false;
		const onClosed = (): void => {
			if (closed || generation !== this._generation) return;
			closed = true;
			if (--this._windows === 0) this.StopInternal();
		};
		this._windows++;
		try { this._options.Open(this._url, onClosed); }
		catch (error) { onClosed(); throw error; }
	}

	private async LaunchInternal(root: string, descriptor: string): Promise<string> {
		const port = await (this._options.Port ?? EditorFreePort)();
		if (this._disposed) throw new Error("The editor host is closed");
		const url = `http://127.0.0.1:${port}/`;
		let failure: string | null = null;
		const child = (this._options.Spawn ?? SpawnProjectProcess)("pnpm", ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
			cwd: this._options.Directory,
			env: { ...process.env, CSE_EDITOR_PROJECT: root, CSE_EDITOR_DESCRIPTOR: descriptor, CSE_EDITOR_BROWSER_TEST: "0" },
			stdio: "ignore",
			shell: process.platform === "win32",
			detached: process.platform !== "win32",
			windowsHide: true,
		});
		this._child = child;
		child.once("error", (error: Error) => { failure = error.message; });
		child.once("exit", (code) => { failure ??= `the editor exited with code ${code}`; });
		const attempts = this._options.Attempts ?? 120;
		const interval = this._options.IntervalMs ?? 500;
		const responds = this._options.Responds ?? EditorPageResponds;
		for (let attempt = 0; attempt < attempts; attempt++) {
			if (failure !== null) {
				this.StopInternal();
				throw new Error(`The editor did not start: ${failure}`);
			}
			const ready = await responds(url);
			if (this._disposed || failure !== null) {
				this.StopInternal();
				throw new Error(`The editor did not start: ${failure ?? "the editor host is closed"}`);
			}
			if (ready) return url;
			await Delay(interval);
		}
		this.StopInternal();
		throw new Error(`The editor did not answer in ${(attempts * interval) / 1000} seconds`);
	}

	private StopInternal(): void {
		const child = this._child;
		const project = this._root;
		this._child = null;
		this._root = "";
		this._url = "";
		this._generation++;
		this._windows = 0;
		if (project !== "") this._options.ReleaseGame?.(project);
		if (child && child.exitCode === null) StopDevProcess(child);
	}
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
