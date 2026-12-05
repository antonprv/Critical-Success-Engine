// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChildProcess, spawn } from "node:child_process";
import { get } from "node:http";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { CSTaskCompletionSource, type CSTask } from "@cse/task";
import { StopDevProcess } from "./Processes";
import { ReadCompileStatus } from "./ProjectCompileStatus";
import { ReadScriptCatalog } from "./ProjectScriptCatalogStatus";
import { ReadModuleReadiness, RetryModuleReadiness } from "./ProjectModuleReadiness";
import { ReadProjectLogs as ReadProjectLogRecords } from "./ProjectLogStatus";
import type { FGameProjectLogSnapshot } from "./ProjectLogStatus";
import type { FGameScriptCatalogSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import type { FGameModuleReadinessSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectModuleReadiness";
import type { FGameCompileSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectCompileStatus";

/** pnpm's command: run through the shell on Windows, which finds whichever it is there - pnpm.exe (pnpm 11 and on), pnpm.cmd (npm's). */
export const Pnpm = "pnpm";

interface FDesktopDevServerOptions {
	CoreDirectory: string;
	DevPollAttempts?: number;
	DevPollMs?: number;
}

type TDevServerOwner = "editor" | "external";

interface FDevServerSlot {
	Process: ChildProcess | null;
	Ready: Promise<string>;
	Url: string | null;
	Generation: number;
	EditorLease: number;
	Owners: Set<TDevServerOwner>;
	Cancelled: boolean;
}

function ProjectKey(file: string): string {
	const path = resolve(file);
	return process.platform === "win32" ? path.toLowerCase() : path;
}

/** Owns one Vite dev process per project and waits for it to serve HTTP. */
export class CSProjectDevServers {
	private readonly _dev = new Map<string, FDevServerSlot>();
	private _disposed = false;
	private _generation = 0;

	public constructor(
		private readonly _options: FDesktopDevServerOptions,
		private readonly _spawn: typeof spawn,
	) {}

	public Dispose(): void {
		this._disposed = true;
		for (const [key, slot] of this._dev) this.StopInternal(key, slot);
	}

	public async Start(file: string, cwd = this._options.CoreDirectory, command = ["exec", "vite"], env: Record<string, string> = { CSE_PROJECT: file }, owner: TDevServerOwner = "external"): Promise<string> {
		if (this._disposed) throw new Error("The project runner is closed");
		const key = ProjectKey(file);
		const running = this._dev.get(key);
		if (running && (running.Process === null || running.Process.exitCode === null)) {
			if (owner === "editor" && !running.Owners.has(owner)) running.EditorLease++;
			running.Owners.add(owner);
			return running.Ready;
		}
		const slot: FDevServerSlot = {
			Process: null, Owners: new Set([owner]), Cancelled: false,
			Url: null, Generation: ++this._generation, EditorLease: 0,
			Ready: Promise.resolve().then(() => this.LaunchDevInternal(key, slot, cwd, command, env)),
		};
		this._dev.set(key, slot);
		try { return await slot.Ready; }
		catch (error) {
			if (this._dev.get(key) === slot) this._dev.delete(key);
			throw error;
		}
	}

	public Release(file: string, owner: TDevServerOwner): void {
		const key = ProjectKey(file);
		const slot = this._dev.get(key);
		if (!slot) return;
		if (owner === "editor") slot.EditorLease++;
		slot.Owners.delete(owner);
		if (slot.Owners.size === 0) this.StopInternal(key, slot);
	}

	/** Read-only; a status request never acquires an editor lease or starts a process. */
	public ReadCompileStatus(file: string): Promise<FGameCompileSnapshot | null> {
		return this.ReadOwnedStatusInternal(file, ReadCompileStatus);
	}

	public async ReadScriptCatalog(file: string): Promise<FGameScriptCatalogSnapshot | null> {
		const result = await this.ReadOwnedStatusInternal(file, ReadScriptCatalog);
		return result ? { server: result.server, ...result.status } : null;
	}

	public ReadModuleReadiness(file: string): Promise<FGameModuleReadinessSnapshot | null> {
		return this.ReadOwnedStatusInternal(file, ReadModuleReadiness);
	}

	public RetryModuleReadiness(file: string): Promise<FGameModuleReadinessSnapshot | null> {
		return this.ReadOwnedStatusInternal(file, RetryModuleReadiness);
	}

	public async ReadProjectLogs(file: string, after = 0): Promise<FGameProjectLogSnapshot | null> {
		const result = await this.ReadOwnedStatusInternal(file, (url) => ReadProjectLogRecords(url, after));
		return result ? { server: result.server, records: result.status } : null;
	}

	private async ReadOwnedStatusInternal<T>(
		file: string, read: (url: string) => Promise<T | null>,
	): Promise<{ server: number; status: T; } | null> {
		const key = ProjectKey(file);
		const slot = this._dev.get(key);
		if (!slot?.Url || !slot.Owners.has("editor")) return null;
		const lease = slot.EditorLease;
		const current = (): boolean => this._dev.get(key) === slot && slot.EditorLease === lease;
		try {
			const status = await read(slot.Url);
			return current() && status !== null
				? { server: slot.Generation, status } : null;
		} catch (error) {
			if (!current()) return null;
			throw error;
		}
	}

	private StopInternal(key: string, slot: FDevServerSlot): void {
		slot.Cancelled = true;
		// Both synchronous callers own the current entry.
		this._dev.delete(key);
		if (slot.Process && slot.Process.exitCode === null) StopDevProcess(slot.Process);
	}

	private CheckStartupInternal(slot: FDevServerSlot): void {
		if (this._disposed) throw new Error("The project runner is closed");
		if (slot.Cancelled) throw new Error("The game dev server was released");
	}

	private async LaunchDevInternal(key: string, slot: FDevServerSlot, cwd: string, command: string[], env: Record<string, string>): Promise<string> {
		this.CheckStartupInternal(slot);
		const port = await FreePort();
		this.CheckStartupInternal(slot);
		const url = `http://127.0.0.1:${port}/`;
		// The editor can already be using this install. Starting a server must not replace its dependencies.
		const child = this._spawn(Pnpm, [...command, "--host", "127.0.0.1", "--port", String(port), "--strictPort", "--logLevel", "info"], {
			cwd, env: { ...process.env, ...env, PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "warn" },
			stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", detached: process.platform !== "win32",
		});
		slot.Process = child;
		return this.WaitForDevInternal(key, slot, child, url);
	}

	private async WaitForDevInternal(key: string, slot: FDevServerSlot, child: ChildProcess, url: string): Promise<string> {
		let failure: string | null = null;
		let output = "";
		const capture = (chunk: Buffer | string): void => { output = (output + chunk.toString()).slice(-8192); };
		let announced = false;
		let stdout = "";
		child.stdout?.on("data", (chunk: Buffer | string) => {
			capture(chunk);
			// Require the spawned Vite to announce this exact endpoint before probing HTTP.
			stdout = (stdout + chunk.toString()).slice(-8192);
			announced ||= stripVTControlCharacters(stdout).split("\n").some(line =>
				/^\s*(?:➜\s*)?Local:\s+(\S+)\s*$/.exec(line)?.[1] === url);
		});
		child.stderr?.on("data", capture);
		const diagnostic = (): string => output.trim() ? `\nDev server output:\n${output.trim()}` : "";
		const forget = (): void => {
			if (this._dev.get(key) === slot) this._dev.delete(key);
		};
		child.once("error", (error) => { failure = error.message; });
		child.once("exit", (code) => {
			failure ??= `the dev server exited with code ${code}`;
			forget();
		});
		const interval = this._options.DevPollMs ?? 500;
		const budget = (this._options.DevPollAttempts ?? 120) * interval;
		const deadline = performance.now() + budget;
		while (true) {
			if (failure !== null || this._disposed || slot.Cancelled) {
				forget();
				throw new Error(`The dev server did not start: ${failure ?? (this._disposed ? "the project runner is closed" : "the game dev server was released")}${diagnostic()}`);
			}
			const remaining = deadline - performance.now();
			if (remaining <= 0) break;
			const responds = announced && await Responds(url, Math.min(1000, remaining));
			if (failure !== null || this._disposed || slot.Cancelled) {
				forget();
				throw new Error(`The dev server did not start: ${failure ?? (this._disposed ? "the project runner is closed" : "the game dev server was released")}${diagnostic()}`);
			}
			if (responds && performance.now() < deadline) {
				slot.Url = url;
				return url;
			}
			const delay = Math.min(interval, deadline - performance.now());
			if (delay <= 0) break;
			const waited = new CSTaskCompletionSource();
			setTimeout(() => waited.TrySetResult(), delay);
			await waited.Task;
		}
		StopDevProcess(child);
		forget();
		throw new Error(`The dev server did not answer in ${budget / 1000} seconds${diagnostic()}`);
	}
}

function FreePort(): CSTask<number> {
	const found = new CSTaskCompletionSource<number>();
	const probe = createSocketServer();
	probe.once("error", found.TrySetError.bind(found));
	probe.listen(0, "127.0.0.1", () => {
		const { port } = probe.address() as AddressInfo;
		probe.close(() => found.TrySetResult(port));
	});
	return found.Task;
}

function Responds(url: string, budget: number): CSTask<boolean> {
	const answered = new CSTaskCompletionSource<boolean>();
	// A socket inactivity timeout is not an absolute request deadline.
	const finish = (ready: boolean): void => {
		clearTimeout(timer);
		request.destroy();
		answered.TrySetResult(ready);
	};
	const request = get(url, response => finish(response.statusCode! < 500)); // readiness needs only the status
	const timer = setTimeout(() => finish(false), budget);
	request.once("error", () => finish(false));
	return answered.Task;
}

/** @deprecated Use CSProjectDevServers. */
export { CSProjectDevServers as ProjectDevServers };
