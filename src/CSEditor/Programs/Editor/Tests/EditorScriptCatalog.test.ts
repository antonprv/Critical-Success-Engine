// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FGameScriptCatalogSnapshot, FScriptCatalogEntry } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CSEditorScriptCatalog } from "../Source/EditorScriptCatalog";

const First: FScriptCatalogEntry = { Name: "CFirst", File: "/Moon/First.ts", Export: "CFirst", Module: "Game", Text: "export class CFirst {}" };
const Second: FScriptCatalogEntry = { Name: "CSecond", File: "/Moon/Second.ts", Export: "CSecond", Module: "Game", Text: "export class CSecond {}" };
function Snapshot(server: number, state: "building" | "ready" | "failed", revision: number, successful: number, entries: readonly FScriptCatalogEntry[], error: string | null = null): FGameScriptCatalogSnapshot {
	return { server, status: { state, revision, completed: state === "building" ? revision - 1 : revision, successful, entries, error } };
}
function Fixture(canApply: () => boolean = () => true) {
	let value: FGameScriptCatalogSnapshot | null = null;
	const read = vi.fn(async (_file: string) => value);
	const apply = vi.fn();
	const report = vi.fn();
	const dismiss = vi.fn();
	const notify = vi.fn(async (_options: unknown): Promise<() => void> => dismiss);
	const observer = new CSEditorScriptCatalog(apply, report, canApply, notify);
	return { observer, host: { ReadGameScriptCatalog: read }, read, apply, report, notify, dismiss, Set: (next: FGameScriptCatalogSnapshot | null) => { value = next; } };
}
async function Tick(ms = 500): Promise<void> { await vi.advanceTimersByTimeAsync(ms); }

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it("applies only successful revisions and preserves the last good catalog through failure", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.read).toHaveBeenCalledExactlyOnceWith("Moon.cseproject");
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First]);
	f.Set(Snapshot(1, "building", 2, 1, [First]));
	await Tick();
	expect(f.apply).toHaveBeenCalledOnce();
	f.Set(Snapshot(1, "failed", 2, 1, [First], "invalid component"));
	await Tick();
	expect(f.apply).toHaveBeenCalledOnce();
	expect(f.report).toHaveBeenCalledExactlyOnceWith("TS/JS compilation failed", "invalid component");
	f.Set(Snapshot(1, "ready", 3, 3, [Second]));
	await Tick();
	expect(f.apply).toHaveBeenLastCalledWith([Second]);
	expect(f.apply).toHaveBeenCalledTimes(2);
	f.observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
});

it("shows pending and successful TS/JS compilation separately from catalog application", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.notify).not.toHaveBeenCalled();

	f.Set(Snapshot(1, "building", 2, 1, [First]));
	await Tick();
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		message: "Compiling TS/JS scripts…", spinner: true, timeout: 0,
	}));
	f.Set(Snapshot(1, "building", 3, 1, [First]));
	await Tick();
	expect(f.notify).toHaveBeenCalledOnce();

	f.Set(Snapshot(1, "ready", 3, 3, [Second]));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(2);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "TS/JS scripts compiled", type: "positive", timeout: 3000,
	}));
	expect(f.apply).toHaveBeenLastCalledWith([Second]);
	expect(f.notify.mock.calls.map(([options]) => (options as { message: string }).message)).toEqual([
		"Compiling TS/JS scripts…", "TS/JS scripts compiled",
	]);
	expect(f.notify.mock.calls.map(([options]) => (options as { message: string }).message)).not.toContain("TS/JS scripts applied");
	f.observer.SetProject();
});

it("keeps failed TS/JS compilation and diagnostics visible until a later successful revision", async () => {
	const f = Fixture();
	const diagnostic = "Moon.ts(8): error TS1005";
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);

	f.Set(Snapshot(1, "building", 2, 1, [First]));
	await Tick();
	f.Set(Snapshot(1, "failed", 2, 1, [First], diagnostic));
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "TS/JS compilation failed", caption: "Open Console for details.",
		type: "negative", timeout: 0, actions: [{ label: "Dismiss", color: "white" }],
	}));
	expect(f.report).toHaveBeenCalledExactlyOnceWith("TS/JS compilation failed", diagnostic);
	await Tick(2000);
	expect(f.notify).toHaveBeenCalledTimes(2);

	f.Set(Snapshot(1, "ready", 3, 3, [Second]));
	await Tick();
	expect(f.notify).toHaveBeenCalledTimes(3);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "TS/JS scripts compiled", type: "positive", timeout: 3000,
	}));
	expect(f.report).toHaveBeenCalledExactlyOnceWith("TS/JS compilation failed", diagnostic);
	f.observer.SetProject();
});

it("dismisses a pending notification when no new successful catalog revision is published", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	f.Set(Snapshot(1, "building", 2, 1, [First]));
	await Tick();
	f.Set(Snapshot(1, "ready", 2, 1, [First]));
	await Tick();
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: "Compiling TS/JS scripts…" }));
	expect(f.dismiss).toHaveBeenCalledOnce();
	f.observer.SetProject();
});

it("dismisses a late TS/JS compile notification after switching projects", async () => {
	const f = Fixture();
	let finish!: (dismiss: () => void) => void;
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.Set(Snapshot(1, "building", 1, 0, []));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.notify).toHaveBeenCalledOnce();

	f.Set(Snapshot(2, "ready", 1, 1, [Second]));
	f.observer.SetProject("Sun.cseproject", f.host);
	await Tick(0);
	const staleDismiss = vi.fn();
	finish(staleDismiss);
	await Tick(0);
	expect(staleDismiss).toHaveBeenCalledOnce();
	f.observer.SetProject();
});

it("retains compiler diagnostics when the notification service rejects", async () => {
	const f = Fixture();
	f.notify.mockRejectedValueOnce(new Error("Notify failed"));
	f.Set(Snapshot(1, "failed", 1, 0, [], "compiler diagnostic"));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.report.mock.calls).toEqual([
		["TS/JS compilation failed", "compiler diagnostic"],
		["Could not show TS/JS compilation notification", "Error: Notify failed"],
	]);
	f.observer.SetProject();
});

it("does not report a late notification failure after switching projects", async () => {
	const f = Fixture();
	let fail!: (error: Error) => void;
	f.notify.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	f.Set(Snapshot(1, "building", 1, 0, []));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	f.Set(Snapshot(2, "ready", 1, 1, [Second]));
	f.observer.SetProject("Sun.cseproject", f.host);
	await Tick(0);
	fail(new Error("late"));
	await Tick(0);
	expect(f.report).not.toHaveBeenCalled();
	f.observer.SetProject();
});
it("applies a last-good revision even if a later failed revision arrives before the poll", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "failed", 3, 2, [Second], "later edit is invalid"));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([Second]);
	expect(f.report).toHaveBeenCalledExactlyOnceWith("TS/JS compilation failed", "later edit is invalid");
	f.observer.SetProject();
});

it("defers structural catalog changes during Play and applies the latest pending revision after Stop", async () => {
	let canApply = false;
	const f = Fixture(() => canApply);
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).not.toHaveBeenCalled();
	f.Set(Snapshot(1, "ready", 2, 2, [Second]));
	await Tick();
	expect(f.apply).not.toHaveBeenCalled();
	canApply = true;
	f.observer.ApplyPending();
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([Second]);
	f.observer.SetProject();
});

it("rejects late responses after a project switch and clears the previous project's catalog", async () => {
	const f = Fixture();
	let finish!: (value: FGameScriptCatalogSnapshot) => void;
	f.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).not.toHaveBeenCalled();
	f.observer.SetProject("Sun.cseproject", f.host);
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([]);
	f.Set(Snapshot(2, "ready", 1, 1, [Second]));
	await Tick();
	finish(Snapshot(1, "ready", 1, 1, [First]));
	await Tick(0);
	expect(f.apply.mock.calls).toEqual([[[]], [[Second]]]);
	f.observer.SetProject();
});

it("resets revision ordering when the owning server generation changes", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	f.Set(Snapshot(2, "ready", 1, 1, [Second]));
	await Tick();
	expect(f.apply).toHaveBeenCalledTimes(2);
	expect(f.apply).toHaveBeenLastCalledWith([Second]);
	f.observer.SetProject();
});

it("does not warn before a server exists, retries transport errors once, and recovers", async () => {
	const f = Fixture();
	f.read.mockRejectedValueOnce(new Error("network"));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.report).toHaveBeenCalledExactlyOnceWith("Project component catalog unavailable", "Error: network");
	f.read.mockRejectedValueOnce(new Error("network again"));
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set(null);
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	await Tick();
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First]);
	f.observer.SetProject();
});

it("does not poll without both a project and a supported host", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon.cseproject", {});
	f.observer.SetProject(undefined, f.host);
	await Tick(2000);
	expect(f.read).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});




it("reapplies the initial snapshot when the same project is explicitly reopened", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply.mock.calls).toEqual([[[First]], [[]], [[First]]]);
	f.observer.SetProject();
});

it("never replaces a pending successful revision with an older one", async () => {
	let bCanApply = false;
	const f = Fixture(() => bCanApply);
	f.Set(Snapshot(1, "ready", 3, 3, [Second]));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	f.Set(Snapshot(1, "ready", 2, 2, [First]));
	await Tick();
	bCanApply = true;
	f.observer.ApplyPending();
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([Second]);
	f.observer.SetProject();
});

it("reports an established server disappearing once and recovers without discarding metadata", async () => {
	const apply = vi.fn();
	const report = vi.fn();
	let value: FGameScriptCatalogSnapshot | null = Snapshot(1, "ready", 1, 1, [First]);
	const observer = new CSEditorScriptCatalog(apply, report);
	observer.SetProject("Moon", { ReadGameScriptCatalog: async () => value });
	await Tick(0);
	value = null;
	await Tick(1000);
	expect(apply).toHaveBeenCalledExactlyOnceWith([First]);
	expect(report).toHaveBeenCalledExactlyOnceWith("Project component catalog unavailable", "The project dev server is no longer available.");
	value = Snapshot(1, "failed", 2, 1, [First]);
	await Tick(1000);
	expect(report).toHaveBeenLastCalledWith("TS/JS compilation failed", "The compiler did not provide diagnostics.");
	expect(report).toHaveBeenCalledTimes(2);
	observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
});

it("ignores an obsolete rejected request after disposal", async () => {
	const f = Fixture();
	let fail!: (error: Error) => void;
	f.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
	f.observer.SetProject("Moon", f.host);
	f.observer.SetProject();
	fail(new Error("closed"));
	await Tick(0);
	expect(f.report).not.toHaveBeenCalled();
	expect(f.apply).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});
