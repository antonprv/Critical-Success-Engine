// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { spawn as Spawn } from "node:child_process";
import { CSTaskCompletionSource, type CSTask } from "@cse/task";
import { Pnpm } from "./ProjectDevServers";

/** Runs `pnpm <args>` in the Core (or `cwd`); fails with the end of its output. */
export function RunBuildCommand(
	spawn: typeof Spawn, args: string[], env: Record<string, string>, cwd: string,
): CSTask {
	const exited = new CSTaskCompletionSource();
	const child = spawn(Pnpm, args, {
		cwd, env: { ...process.env, ...env },
		stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32",
	});
	let tail = "";
	const keep = (chunk: Buffer): void => {
		tail = (tail + chunk.toString()).slice(-2000);
	};
	child.stdout?.on("data", keep);
	child.stderr?.on("data", keep);
	child.once("error", (error) => exited.TrySetError(
		new Error(`Could not start pnpm: ${error.message}`),
	));
	child.once("exit", (code) => code === 0
		? exited.TrySetResult()
		: exited.TrySetError(new Error(`The build failed (exit code ${code}):\n${tail.trim()}`)));
	return exited.Task;
}
