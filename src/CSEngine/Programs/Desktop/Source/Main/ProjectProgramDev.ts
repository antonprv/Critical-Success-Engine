// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { RunBuildCommand } from "./ProjectBuildCommand";
import { ProgramConfig } from "./ProjectBuilder";
import type { CSProjectDevServers } from "./ProjectDevServers";

/**
 * A program in development: its page from @cse/program's dev server (hot reload), in a window of its own Electron
 * shell (main and preload built into Intermediate/Shell/DevShell), which loads the server's page (CSE_PROGRAM_URL).
 */
export async function StartProgramDev(
	file: string,
	programDirectory: string,
	electronPath: string | undefined,
	devServers: CSProjectDevServers,
	spawnProcess: typeof spawn,
	isDisposed: () => boolean,
): Promise<void> {
	const shell = join(dirname(file), "Intermediate", "Shell", "DevShell");
	const env = { CSE_PROJECT: file, CSE_OUT_DIR: shell, CSE_CONFIGURATION: "Dev" };
	const url = await devServers.Start(file, programDirectory, ["exec", "vite", ...ProgramConfig], env);
	for (const pass of [["--mode", "main"], ["--mode", "preload"]]) {
		if (isDisposed()) throw new Error("The project runner is closed");
		await RunBuildCommand(spawnProcess, ["exec", "vite", "build", ...ProgramConfig, ...pass], env, programDirectory);
	}
	if (isDisposed()) throw new Error("The project runner is closed");
	const name = basename(file, ".cseproject");
	writeFileSync(join(shell, "package.json"), `${JSON.stringify({ name: name.toLowerCase(), productName: name, version: "1.0.0", main: "main.cjs" }, null, 2)}\n`);
	const child = spawnProcess(electronPath ?? process.execPath, [shell], { cwd: shell, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, CSE_PROGRAM_URL: url }, stdio: "ignore", detached: true });
	child.once("error", () => undefined);
	child.unref();
}
