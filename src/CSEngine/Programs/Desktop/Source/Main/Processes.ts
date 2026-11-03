// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { execFileSync, type ChildProcess } from "node:child_process";

/** pnpm starts a shell and Vite: stopping only pnpm leaves the server and its port alive. */
export function StopDevProcess(child: Pick<ChildProcess, "pid" | "kill">, platform = process.platform): void {
	if (child.pid !== undefined) {
		try {
			if (platform === "win32") execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
			else process.kill(-child.pid, "SIGTERM");
			return;
		} catch {
			// The process may already have exited, or may not own a process group.
		}
	}
	child.kill();
}
