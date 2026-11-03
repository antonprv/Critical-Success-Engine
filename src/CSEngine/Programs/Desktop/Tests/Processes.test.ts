// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { execFileSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { StopDevProcess } from "../Source/Main/Processes";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.mocked(execFileSync).mockReset(); });

it("stops the Windows process tree, including the shell and Vite", () => {
	const child = { pid: 123, kill: vi.fn() };
	StopDevProcess(child, "win32");
	expect(execFileSync).toHaveBeenCalledWith("taskkill.exe", ["/PID", "123", "/T", "/F"], { stdio: "ignore", windowsHide: true });
	expect(child.kill).not.toHaveBeenCalled();
});

it("signals the isolated Unix process group instead of only its parent", () => {
	const signal = vi.spyOn(process, "kill").mockReturnValue(true);
	StopDevProcess({ pid: 123, kill: vi.fn() }, "linux");
	expect(signal).toHaveBeenCalledWith(-123, "SIGTERM");
	expect(execFileSync).not.toHaveBeenCalled();
});

it("falls back to the child when no PID was assigned or the process has already exited", () => {
	const kill = vi.fn();
	StopDevProcess({ kill });
	vi.mocked(execFileSync).mockImplementation(() => { throw new Error("Process not found"); });
	StopDevProcess({ pid: 123, kill }, "win32");
	expect(kill).toHaveBeenCalledTimes(2);
});
