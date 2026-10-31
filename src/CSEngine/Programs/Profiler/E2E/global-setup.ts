// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

/** Where the e2e build of the profiler goes (its page, main.cjs and preload.cjs). */
export const Out = resolve(import.meta.dirname, "../../../Intermediate/Programs/ProfilerE2E");

/** Builds the profiler as the desktop app does (@cse/program's Vite, three passes), a Dev build. */
export default function Setup(): void {
	const program = resolve(import.meta.dirname, "../../../Modules/Engine/Program");
	const env = { ...process.env, CSE_PROJECT: resolve(import.meta.dirname, "../Profiler.cseproject"), CSE_OUT_DIR: Out, CSE_CONFIGURATION: "Dev" };
	const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
	for (const mode of [[], ["--mode", "main"], ["--mode", "preload"]]) {
		execFileSync(pnpm, ["exec", "vite", "build", "--configLoader", "runner", "--config", join("Build", "vite.program.config.ts"), ...mode], { cwd: program, env, stdio: "inherit", shell: process.platform === "win32" });
	}
}
