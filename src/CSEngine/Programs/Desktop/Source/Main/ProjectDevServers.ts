// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ChildProcess, spawn } from "node:child_process";
import { get } from "node:http";
import { stripVTControlCharacters } from "node:util";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { CSTaskCompletionSource, type CSTask } from "@cse/task";
import { StopDevProcess } from "./Processes";

/** pnpm's command: run through the shell on Windows, which finds whichever it is there - pnpm.exe (pnpm 11 and on), pnpm.cmd (npm's). */
export const Pnpm = "pnpm";

interface FDesktopDevServerOptions {
	CoreDirectory: string;
	DevPollAttempts?: number;
	DevPollMs?: number;
}

/** Owns one Vite dev process per project and waits for it to serve HTTP. */
export class CSProjectDevServers {
	private readonly _dev = new Map<string, { Process: ChildProcess; Ready: Promise<string>; }>();
	private readonly _starting = new Map<string, Promise<string>>();
	private _disposed = false;

	public constructor(
		private readonly _options: FDesktopDevServerOptions,
		private readonly _spawn: typeof spawn,
	) {}

	public Dispose(): void {
		this._disposed = true;
		for (const { Process } of this._dev.values()) StopDevProcess(Process);
		this._dev.clear();
	}

	public async Start(file: string, cwd = this._options.CoreDirectory, command = ["exec", "vite"], env: Record<string, string> = { CSE_PROJECT: file }): Promise<string> {
		const running = this._dev.get(file);
		if (running && running.Process.exitCode === null) return running.Ready;
		const pending = this._starting.get(file);
		if (pending) return pending;
		const start = this.LaunchDevInternal(file, cwd, command, env);
		this._starting.set(file, start);
		try { return await start; }
		finally { this._starting.delete(file); }
	}

	private async LaunchDevInternal(file: string, cwd: string, command: string[], env: Record<string, string>): Promise<string> {
		const port = await FreePort();
		if (this._disposed) throw new Error("The project runner is closed");
		const url = `http://127.0.0.1:${port}/`;
		// The editor can already be using this install. Starting a server must not replace its dependencies.
		const child = this._spawn(Pnpm, [...command, "--host", "127.0.0.1", "--port", String(port), "--strictPort", "--logLevel", "info"], {
			cwd, env: { ...process.env, ...env, PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "warn" },
			stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", detached: process.platform !== "win32",
		});
		const ready = this.WaitForDevInternal(file, child, url);
		this._dev.set(file, { Process: child, Ready: ready });
		return ready;
	}

	private async WaitForDevInternal(file: string, child: ChildProcess, url: string): Promise<string> {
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
			if (this._dev.get(file)?.Process === child) this._dev.delete(file);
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
			if (failure !== null || this._disposed) {
				forget();
				throw new Error(`The dev server did not start: ${failure ?? "the project runner is closed"}${diagnostic()}`);
			}
			const remaining = deadline - performance.now();
			if (remaining <= 0) break;
			const responds = announced && await Responds(url, Math.min(1000, remaining));
			if (failure !== null || this._disposed) {
				forget();
				throw new Error(`The dev server did not start: ${failure ?? "the project runner is closed"}${diagnostic()}`);
			}
			if (responds && performance.now() < deadline) return url;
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
