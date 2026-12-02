// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FGameCompileSnapshot, FScriptsCompileStatus } from "@cse/core/Engine/Projects/ProjectCompileStatus";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CSEditorCompileStatus } from "../Source/EditorCompileStatus";

function Snapshot(state: FScriptsCompileStatus["state"], revision = 1, server = 1): FGameCompileSnapshot {
	return {
		server, status: {
			state, revision, completed: state === "building" ? revision - 1 : revision,
			successful: state === "ready" ? revision : Math.max(0, revision - 1),
			error: state === "failed" ? "Game.cs(4): error CS1002" : null,
		},
	};
}

function Fixture() {
	const dismiss = vi.fn();
	const notify = vi.fn(async (_options: unknown): Promise<() => void> => dismiss);
	const report = vi.fn();
	const observer = new CSEditorCompileStatus(notify, report);
	let result: FGameCompileSnapshot | null = null;
	const read = vi.fn(async (_file: string) => result);
	const host = { ReadGameCompileStatus: read };
	return { observer, host, read, notify, report, dismiss, Set: (value: FGameCompileSnapshot | null) => { result = value; } };
}

async function Tick(ms = 500): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it("reports real progress once, coalesces revisions, and distinguishes publication from live apply", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.read).toHaveBeenCalledExactlyOnceWith("Moon");
	expect(f.notify).not.toHaveBeenCalled();
	f.Set(Snapshot("building"));
	await Tick();
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		message: "Compiling C# scripts…", timeout: 0, spinner: true,
	}));
	await Tick();
	f.Set(Snapshot("building", 2));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("ready", 2));
	await Tick();
	expect(f.dismiss).toHaveBeenCalledOnce();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "C# scripts compiled", type: "positive", timeout: 3000,
	}));
	expect(f.report.mock.calls.map(call => call[0])).toEqual(["Compiling C# scripts…", "C# scripts compiled"]);
	await Tick(1500);
	expect(f.notify).toHaveBeenCalledTimes(2);
	f.observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
	expect(f.dismiss).toHaveBeenCalledTimes(2);
});

it("retains real errors in Console, uses a dismissible persistent toast, and recovers on save", async () => {
	const f = Fixture();
	f.Set(Snapshot("ready"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.notify).not.toHaveBeenCalled();
	f.Set(Snapshot("failed", 2));
	await Tick();
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		message: "C# compilation failed", caption: "Open Console for details.", type: "negative", timeout: 0,
		actions: [{ label: "Dismiss", color: "white" }],
	}));
	expect(f.report).toHaveBeenCalledExactlyOnceWith("C# compilation failed", "Game.cs(4): error CS1002");
	await Tick(1500);
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("building", 3));
	await Tick();
	f.Set(Snapshot("ready", 3));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(3);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({ message: "C# scripts compiled" }));
	f.observer.SetProject();
});

it("never overlaps reads for one project and rejects late responses after switching", async () => {
	const f = Fixture();
	let finish!: (value: FGameCompileSnapshot) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.observer.SetProject("Moon", f.host);
	await Tick(2000);
	expect(f.read).toHaveBeenCalledOnce();
	f.Set(Snapshot("building", 1, 2));
	f.observer.SetProject("Sun", f.host);
	await Tick(0);
	expect(f.read).toHaveBeenLastCalledWith("Sun");
	expect(f.notify).toHaveBeenCalledOnce();
	finish(Snapshot("failed"));
	await Tick(0);
	expect(f.notify).toHaveBeenCalledOnce();
	expect(f.report.mock.calls.map(call => call[0])).toEqual(["Compiling C# scripts…"]);
	f.observer.SetProject();
	await Tick(3000);
	expect(f.read).toHaveBeenCalledTimes(2);
	expect(vi.getTimerCount()).toBe(0);
});

it("dismisses a toast whose async creation finishes after a project switch", async () => {
	const f = Fixture();
	let finish!: (dismiss: () => void) => void;
	const oldDismiss = vi.fn();
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.Set(Snapshot("building"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.notify).toHaveBeenCalledOnce();
	f.observer.SetProject();
	finish(oldDismiss);
	await Tick(0);
	expect(oldDismiss).toHaveBeenCalledOnce();
	expect(f.dismiss).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});

it("distinguishes a transport error from a compile error and retries without a toast storm", async () => {
	const f = Fixture();
	f.read.mockRejectedValueOnce(new Error("network"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: "Compilation status unavailable", type: "warning" }));
	f.read.mockRejectedValueOnce(new Error("network again"));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("building"));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(2);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Compiling C# scripts…" }));
	f.observer.SetProject();
});

it("does not poll without a project and a supported host", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", {});
	f.observer.SetProject(undefined, f.host);
	await Tick(2000);
	expect(f.read).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});

it("clears a lost server warning on recovery, accepts a new server and ignores older revisions", async () => {
	const f = Fixture();
	f.Set(Snapshot("ready", 3));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("failed", 2));
	await Tick();
	expect(f.notify).not.toHaveBeenCalled();
	f.Set(null);
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({ message: "Compilation status unavailable" }));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("ready", 3));
	await Tick();
	expect(f.dismiss).toHaveBeenCalledOnce();
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("ready", 4));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(2);
	f.Set(Snapshot("ready", 1, 2));
	await Tick();
	expect(f.dismiss).toHaveBeenCalledTimes(2);
	expect(f.notify).toHaveBeenCalledTimes(2);
	f.Set(Snapshot("building", 2, 2));
	await Tick();
	f.Set(Snapshot("cancelled", 2, 2));
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({ message: "C# compilation cancelled" }));
	f.Set(Snapshot("absent", 0, 3));
	await Tick();
	expect(f.dismiss).toHaveBeenCalledTimes(4);
	expect(f.notify).toHaveBeenCalledTimes(4);
	f.observer.SetProject();
});

it("retains a failed build with no diagnostic and recovers when notifications themselves fail", async () => {
	const f = Fixture();
	const failure = Snapshot("failed");
	failure.status.error = null;
	f.Set(failure);
	f.notify.mockRejectedValueOnce(new Error("Notify failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report.mock.calls).toEqual([
		["C# compilation failed", "The compiler did not provide diagnostics."],
		["Could not show compilation notification", "Error: Notify failed"],
	]);
	f.Set(Snapshot("ready", 2));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(2);
	f.observer.SetProject();
});

it("ignores transport and notification errors arriving after disposal", async () => {
	const f = Fixture();
	let rejectRead!: (error: Error) => void;
	f.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject; }));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.observer.SetProject();
	rejectRead(new Error("closed"));
	await Tick(0);
	expect(f.report).not.toHaveBeenCalled();
	let rejectNotify!: (error: Error) => void;
	f.notify.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectNotify = reject; }));
	f.Set(Snapshot("building"));
	f.observer.SetProject("Sun", f.host);
	await Tick(0);
	f.observer.SetProject();
	rejectNotify(new Error("closed"));
	await Tick(0);
	expect(f.report.mock.calls.map(call => call[0])).toEqual(["Compiling C# scripts…"]);
	expect(vi.getTimerCount()).toBe(0);
});
