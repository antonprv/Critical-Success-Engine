// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameModuleReadiness, FGameModuleReadinessSnapshot,
} from "@cse/core/Engine/Projects/ProjectModuleReadiness";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CSEditorModuleReadiness } from "../Source/EditorModuleReadiness";

function Snapshot(
	state: FGameModuleReadiness["state"],
	server = 1,
): FGameModuleReadinessSnapshot {
	return {
		server,
		status: state === "failed"
			? { state, error: "Source/App.ts: missing import" }
			: { state },
	};
}

function Fixture() {
	const dismiss = vi.fn();
	const notify = vi.fn(async (_options: unknown): Promise<() => void> => dismiss);
	const report = vi.fn();
	const observer = new CSEditorModuleReadiness(notify, report);
	let result: FGameModuleReadinessSnapshot | null = null;
	const read = vi.fn(async (_file: string) => result);
	const retry = vi.fn(async (
		_file: string,
	): Promise<FGameModuleReadinessSnapshot | null> => {
		result = Snapshot("preparing");
		return result;
	});
	const host = {
		ReadGameModuleReadiness: read,
		RetryGameModulePreparation: retry,
	};
	return {
		observer, host, read, retry, notify, report, dismiss,
		Set: (value: FGameModuleReadinessSnapshot | null) => { result = value; },
	};
}

async function Tick(ms = 500): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it("reports preparation once and resolves Play only after module readiness", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.read).toHaveBeenCalledExactlyOnceWith("Moon");
	const ready = f.observer.WaitUntilReady();
	await Tick();
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		message: "Preparing game modules…", spinner: true, timeout: 0,
	}));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.Set(Snapshot("ready"));
	await Tick();
	await expect(ready).resolves.toBeUndefined();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Game modules ready", type: "positive", timeout: 3000,
	}));
	f.observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
});

it("retains module preparation diagnostics and rejects Play on failure", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const ready = f.observer.WaitUntilReady();
	const failed = expect(ready).rejects.toThrow("Source/App.ts: missing import");
	f.Set(Snapshot("failed"));
	await Tick();
	await failed;
	expect(f.notify).toHaveBeenNthCalledWith(1, expect.objectContaining({
		message: "Preparing game modules…", spinner: true, timeout: 0,
	}));
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Game module preparation failed", type: "negative", timeout: 0,
		caption: "Open Console for details.",
	}));
	expect(f.report).toHaveBeenCalledWith(
		"Game module preparation failed", "Source/App.ts: missing import",
	);
	f.observer.SetProject();
});

it("retries a failed preparation through the owned Desktop host", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.observer.NeedsRetry).toBe(true);
	await f.observer.Retry();
	expect(f.retry).toHaveBeenCalledExactlyOnceWith("Moon");
	expect(f.observer.NeedsRetry).toBe(false);
	const ready = f.observer.WaitUntilReady();
	f.Set(Snapshot("ready"));
	await Tick();
	await expect(ready).resolves.toBeUndefined();
	f.observer.SetProject();
});

it("rejects cancelled waits and ignores late responses after a project switch", async () => {
	const f = Fixture();
	let finish!: (value: FGameModuleReadinessSnapshot) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const controller = new AbortController();
	f.Set(Snapshot("preparing"));
	const cancelled = f.observer.WaitUntilReady(controller.signal);
	const cancelledResult = expect(cancelled).rejects.toThrow("cancelled");
	controller.abort();
	await cancelledResult;
	f.Set(null);
	f.observer.SetProject("Sun", f.host);
	await Tick(0);
	f.Set(Snapshot("ready", 2));
	finish(Snapshot("failed"));
	await Tick();
	expect(f.report).toHaveBeenCalledExactlyOnceWith(
		"Preparing game modules…", undefined,
	);
	expect(f.report).not.toHaveBeenCalledWith(
		"Game module preparation failed", expect.anything(),
	);
	f.observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
});

it("times out a Play wait without stopping readiness observation", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const ready = f.observer.WaitUntilReady(undefined, 1000);
	const timedOut = expect(ready).rejects.toThrow("did not become ready");
	await Tick(1000);
	await timedOut;
	expect(f.read).toHaveBeenCalled();
	f.observer.SetProject();
});

it("distinguishes a lost owned server from a not-yet-started server", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.notify).not.toHaveBeenCalled();
	f.Set(Snapshot("preparing"));
	await Tick();
	f.Set(null);
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Module readiness unavailable", type: "warning",
	}));
	f.observer.SetProject();
});

it("does not poll without a project and supported host", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", {});
	f.observer.SetProject(undefined, f.host);
	await Tick(2000);
	expect(f.read).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});


it("rejects a pending Play wait when the owned server disappears before its first status", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const waiting = f.observer.WaitUntilReady();
	const failed = expect(waiting).rejects.toThrow("no longer available");
	f.Set(null);
	await Tick();
	await failed;
	expect(f.observer.NeedsRetry).toBe(true);
	f.observer.SetProject();
});

it("joins a retry already started by another editor window", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.retry.mockResolvedValueOnce(null);
	f.Set(Snapshot("preparing"));
	await f.observer.Retry();
	expect(f.read).toHaveBeenLastCalledWith("Moon");
	expect(f.observer.NeedsRetry).toBe(false);
	const ready = f.observer.WaitUntilReady();
	f.Set(Snapshot("ready"));
	await Tick();
	await expect(ready).resolves.toBeUndefined();
	f.observer.SetProject();
});


it("ignores an earlier no-server poll after Play has acquired the server", async () => {
	const f = Fixture();
	let finishFirstRead!: (value: FGameModuleReadinessSnapshot | null) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => {
		finishFirstRead = resolve;
	}));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("preparing"));
	const ready = f.observer.WaitUntilReady();
	finishFirstRead(null);
	await Tick(0);
	f.Set(Snapshot("ready"));
	await Tick();
	await expect(ready).resolves.toBeUndefined();
	expect(f.observer.NeedsRetry).toBe(false);
	f.observer.SetProject();
});


it("rejects retry without a failed preparation or retry-capable host", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await expect(f.observer.Retry()).rejects.toThrow("cannot be retried");
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Sun", {
		ReadGameModuleReadiness: f.read,
	});
	await Tick(0);
	await expect(f.observer.Retry()).rejects.toThrow("cannot be retried");
	f.observer.SetProject();
});

it("rejects a retry that is already cancelled", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const controller = new AbortController();
	controller.abort();
	await expect(f.observer.Retry(controller.signal)).rejects.toThrow("cancelled");
	f.observer.SetProject();
});

it("cancels a retry response after the editor changes projects", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	let finish!: (value: FGameModuleReadinessSnapshot | null) => void;
	f.retry.mockImplementationOnce(() => new Promise<FGameModuleReadinessSnapshot | null>(
		resolve => { finish = resolve; },
	));
	const retry = f.observer.Retry();
	const cancelled = expect(retry).rejects.toThrow("cancelled");
	f.observer.SetProject("Sun", f.host);
	finish(Snapshot("preparing"));
	await cancelled;
	f.observer.SetProject();
});

it("cancels a conflict-status read after Retry was aborted", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.retry.mockResolvedValueOnce(null);
	let finish!: (value: FGameModuleReadinessSnapshot | null) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	const controller = new AbortController();
	const retry = f.observer.Retry(controller.signal);
	const cancelled = expect(retry).rejects.toThrow("cancelled");
	await Promise.resolve();
	controller.abort();
	finish(Snapshot("preparing"));
	await cancelled;
	f.observer.SetProject();
});

it.each([
	["missing", null],
	["failed", Snapshot("failed")],
] as const)("rejects a concurrent retry whose current status is %s", async (_label, status) => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.retry.mockResolvedValueOnce(null);
	f.read.mockResolvedValueOnce(status);
	await expect(f.observer.Retry()).rejects.toThrow(
		status?.status.state === "failed"
			? "Source/App.ts: missing import"
			: "did not accept",
	);
	f.observer.SetProject();
});

it("continues retry when the status poll timer was cleared by an unavailable read", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.read.mockRejectedValueOnce(new Error("socket reset"));
	await expect(f.observer.WaitUntilReady()).rejects.toThrow("socket reset");
	expect(f.observer.NeedsRetry).toBe(true);
	await f.observer.Retry();
	expect(f.observer.NeedsRetry).toBe(false);
	f.observer.SetProject();
});

it("requires a project host and rejects an already-cancelled Play wait", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", {});
	await expect(f.observer.WaitUntilReady()).rejects.toThrow("not available");
	f.observer.SetProject("Moon", f.host);
	const controller = new AbortController();
	controller.abort();
	await expect(f.observer.WaitUntilReady(controller.signal)).rejects.toThrow("cancelled");
	f.observer.SetProject();
});

it("returns immediately for a ready snapshot and rejects an already-failed snapshot", async () => {
	const f = Fixture();
	f.Set(Snapshot("ready"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	await expect(f.observer.WaitUntilReady()).resolves.toBeUndefined();
	f.Set(Snapshot("failed"));
	await Tick();
	await expect(f.observer.WaitUntilReady()).rejects.toThrow("Source/App.ts: missing import");
	f.observer.SetProject();
});

it("marks a status-read exception unavailable and preserves its error", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.read.mockRejectedValueOnce(new Error("socket reset"));
	await expect(f.observer.WaitUntilReady()).rejects.toThrow("socket reset");
	expect(f.observer.NeedsRetry).toBe(true);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Module readiness unavailable", type: "warning",
	}));
	f.observer.SetProject();
});

it("resumes polling when a status read fails after Play is cancelled", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	let fail!: (error: Error) => void;
	f.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	const controller = new AbortController();
	const waiting = f.observer.WaitUntilReady(controller.signal);
	const cancelled = expect(waiting).rejects.toThrow("cancelled");
	await Promise.resolve();
	controller.abort();
	fail(new Error("late socket reset"));
	await cancelled;
	expect(f.observer.NeedsRetry).toBe(false);
	f.observer.SetProject();
});

it("does not resume a failed status read after the project changes", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	let fail!: (error: Error) => void;
	f.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	const waiting = f.observer.WaitUntilReady();
	const cancelled = expect(waiting).rejects.toThrow("cancelled");
	f.observer.SetProject("Sun", f.host);
	f.Set(null);
	fail(new Error("late socket reset"));
	await cancelled;
	await Tick(0);
	expect(f.observer.NeedsRetry).toBe(false);
	f.observer.SetProject();
});

it("does not apply a status read completed after the project changes", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	let finish!: (value: FGameModuleReadinessSnapshot | null) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	const waiting = f.observer.WaitUntilReady();
	const cancelled = expect(waiting).rejects.toThrow("cancelled");
	f.observer.SetProject("Sun", f.host);
	f.Set(null);
	finish(Snapshot("failed"));
	await cancelled;
	await Tick(0);
	expect(f.report).not.toHaveBeenCalledWith(
		"Game module preparation failed", expect.anything(),
	);
	f.observer.SetProject();
});

it("reports an unavailable server when polling throws and does not repeat the warning", async () => {
	const f = Fixture();
	f.read.mockRejectedValue(new Error("socket reset"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.observer.NeedsRetry).toBe(true);
	expect(f.notify).toHaveBeenCalledOnce();
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.observer.SetProject();
});

it("ignores an older server generation and dismisses a failed state that recovers", async () => {
	const f = Fixture();
	f.Set(Snapshot("ready", 2));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("failed", 1));
	await Tick();
	expect(f.observer.NeedsRetry).toBe(false);
	expect(f.report).not.toHaveBeenCalledWith(
		"Game module preparation failed", expect.anything(),
	);
	f.Set(Snapshot("failed", 2));
	await Tick();
	expect(f.observer.NeedsRetry).toBe(true);
	f.Set(Snapshot("ready", 2));
	await Tick();
	expect(f.dismiss).toHaveBeenCalled();
	f.observer.SetProject();
});

it("reports repeated failures only once", async () => {
	const f = Fixture();
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("failed"));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();
	f.observer.SetProject();
});

it("reports a notification failure without losing the readiness diagnostic", async () => {
	const f = Fixture();
	f.notify.mockRejectedValueOnce(new Error("toast failed"));
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report).toHaveBeenCalledWith(
		"Could not show module readiness notification", "Error: toast failed",
	);
	f.observer.SetProject();
});

it("dismisses a notification that resolves after its project was closed", async () => {
	const f = Fixture();
	let finish!: (dismiss: () => void) => void;
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.observer.SetProject();
	finish(f.dismiss);
	await Promise.resolve();
	expect(f.dismiss).toHaveBeenCalledOnce();
});

it("ignores a notification failure after its project was closed", async () => {
	const f = Fixture();
	let fail!: (error: Error) => void;
	f.notify.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.observer.SetProject();
	fail(new Error("late toast failure"));
	await Promise.resolve();
	expect(f.report).not.toHaveBeenCalledWith(
		"Could not show module readiness notification", expect.anything(),
	);
});


it("rejects a waiter when Play is aborted after the fresh status arrives", async () => {
	const f = Fixture();
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	const controller = new AbortController();
	const waiting = f.observer.WaitUntilReady(controller.signal);
	const cancelled = expect(waiting).rejects.toThrow("cancelled");
	await Promise.resolve();
	controller.abort();
	await cancelled;
	f.observer.SetProject();
});

it("ignores a poll error that arrives after the project changes", async () => {
	const f = Fixture();
	let fail!: (error: Error) => void;
	f.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.observer.SetProject("Sun", f.host);
	f.Set(null);
	fail(new Error("late socket reset"));
	await Tick(0);
	expect(f.notify).not.toHaveBeenCalled();
	f.observer.SetProject();
});

it("dismisses a superseded preparation toast that finishes creating after readiness", async () => {
	const f = Fixture();
	const pendingDismiss = vi.fn();
	const readyDismiss = vi.fn();
	let finish!: (dismiss: () => void) => void;
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.notify.mockResolvedValueOnce(readyDismiss);
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("ready"));
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Game modules ready",
	}));
	finish(pendingDismiss);
	await Tick(0);
	expect(pendingDismiss).toHaveBeenCalledOnce();
	expect(readyDismiss).not.toHaveBeenCalled();
	f.observer.SetProject();
	expect(readyDismiss).toHaveBeenCalledOnce();
});

it("dismisses a late failed toast when the server becomes ready directly", async () => {
	const f = Fixture();
	let finish!: (dismiss: () => void) => void;
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.Set(Snapshot("failed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("ready"));
	await Tick();
	finish(f.dismiss);
	await Tick(0);
	expect(f.dismiss).toHaveBeenCalledOnce();
	f.observer.SetProject();
	expect(f.dismiss).toHaveBeenCalledOnce();
});

it("ignores notification errors from superseded readiness states", async () => {
	const f = Fixture();
	let reject!: (error: Error) => void;
	f.notify.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
	f.Set(Snapshot("preparing"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot("ready"));
	await Tick();
	reject(new Error("obsolete notification"));
	await Tick(0);
	expect(f.report).not.toHaveBeenCalledWith(
		"Could not show module readiness notification", expect.anything(),
	);
	f.observer.SetProject();
});
