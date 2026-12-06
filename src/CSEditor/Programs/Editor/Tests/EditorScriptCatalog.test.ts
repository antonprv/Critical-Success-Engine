// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FGameScriptCatalogSnapshot, FManagedComponentCatalogSnapshot,
	FManagedComponentDeclaration, FScriptCatalogEntry,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CSEditorCompileStatus } from "../Source/EditorCompileStatus";
import { CSEditorScriptCatalog } from "../Source/EditorScriptCatalog";

const First: FScriptCatalogEntry = { Name: "CFirst", File: "/Moon/First.ts", Export: "CFirst", Module: "Game", Text: "export class CFirst {}" };
const Second: FScriptCatalogEntry = { Name: "CSecond", File: "/Moon/Second.ts", Export: "CSecond", Module: "Game", Text: "export class CSecond {}" };
const ManagedAbsent: FManagedComponentCatalogSnapshot = {
	state: "absent", revision: 0, completed: 0, successful: 0, error: null, catalog: null,
};
const ManagedFirst: FManagedComponentDeclaration = {
	Name: "BallWatcher",
	FullName: "Game.Scripts.BallWatcher",
	DisplayName: "Ball Watcher",
	ScriptAliases: ["BallWatcher"],
	Members: [{
		Name: "HudKey", DeclaringType: "Game.Scripts.BallWatcher",
		Type: "System.String", Kind: "field", Writable: true,
		Exposed: true, DisplayName: "HUD key",
	}],
	SourceLocations: [{ File: "Source/Scripts/BallWatcher.cs", Line: 19, Column: 2 }],
};
const ManagedSecond: FManagedComponentDeclaration = {
	...ManagedFirst,
	Name: "Other",
	FullName: "Game.Scripts.Other",
	DisplayName: "Other",
	ScriptAliases: ["Other"],
};
function ManagedSnapshot(
	state: "building" | "ready" | "failed",
	revision: number,
	successful: number,
	components: readonly FManagedComponentDeclaration[],
	error: string | null = null,
): FManagedComponentCatalogSnapshot {
	return {
		state, revision, completed: state === "building" ? revision - 1 : revision,
		successful, error,
		catalog: successful === 0 ? null : {
			AssemblyName: "Game",
			ModuleVersionId: "11111111-2222-4333-8444-555555555555",
			Components: components,
		},
	};
}
function Snapshot(
	server: number,
	state: "building" | "ready" | "failed",
	revision: number,
	successful: number,
	entries: readonly FScriptCatalogEntry[],
	error: string | null = null,
	managed: FManagedComponentCatalogSnapshot = ManagedAbsent,
): FGameScriptCatalogSnapshot {
	return {
		server,
		status: { state, revision, completed: state === "building" ? revision - 1 : revision, successful, entries, error },
		managed,
	};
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
	expect(f.report).toHaveBeenLastCalledWith("TS/JS scripts compiled", "");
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
	expect(f.notify).toHaveBeenCalledTimes(3);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Project component catalog applied", caption: "TS/JS r3",
		type: "positive", timeout: 3000,
	}));
	expect(f.apply).toHaveBeenLastCalledWith([Second]);
	expect(f.notify.mock.calls.map(([options]) => (options as { message: string }).message)).toEqual([
		"Compiling TS/JS scripts…", "TS/JS scripts compiled", "Project component catalog applied",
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
	expect(f.notify).toHaveBeenCalledTimes(4);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Project component catalog applied", caption: "TS/JS r3",
		type: "positive", timeout: 3000,
	}));
	expect(f.report.mock.calls).toEqual([
		["TS/JS compilation failed", diagnostic],
		["TS/JS scripts compiled", ""],
	]);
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
	expect(f.apply.mock.calls).toEqual([[[First]], [[]], [[Second]]]);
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


it("applies managed C# revisions independently and preserves last-good metadata through failure", async () => {
	const f = Fixture();
	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst]),
	));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First], [ManagedFirst]);
	expect(f.notify).not.toHaveBeenCalled();

	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("building", 2, 1, [ManagedFirst]),
	));
	await Tick();
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Compiling C# scripts…", spinner: true, timeout: 0,
	}));
	expect(f.apply).toHaveBeenCalledOnce();

	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("failed", 2, 1, [ManagedFirst], "compile failed"),
	));
	await Tick();
	expect(f.report).toHaveBeenCalledExactlyOnceWith("C# compilation failed", "compile failed");
	expect(f.apply).toHaveBeenCalledOnce();

	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 3, 3, [ManagedSecond]),
	));
	await Tick();
	expect(f.apply).toHaveBeenLastCalledWith([First], [ManagedSecond]);
	expect(f.apply).toHaveBeenCalledTimes(2);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Project component catalog applied", caption: "C# r3",
		type: "positive", timeout: 3000,
	}));
	f.observer.SetProject();
});

it("defers managed component changes during Play and applies the latest catalog after Stop", async () => {
	let canApply = false;
	const f = Fixture(() => canApply);
	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst]),
	));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).not.toHaveBeenCalled();

	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 2, 2, [ManagedSecond]),
	));
	await Tick();
	expect(f.apply).not.toHaveBeenCalled();
	canApply = true;
	f.observer.ApplyPending();
	await Tick(0);
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First], [ManagedSecond]);
	expect(f.notify).toHaveBeenLastCalledWith(expect.objectContaining({
		message: "Project component catalog applied", caption: "TS/JS r1 · C# r2",
	}));
	f.observer.SetProject();
});

it("clears managed declarations when the project stops publishing a C# catalog", async () => {
	const f = Fixture();
	f.Set(Snapshot(
		1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst]),
	));
	f.observer.SetProject("Moon.cseproject", f.host);
	await Tick(0);
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First], [ManagedFirst]);

	f.Set(Snapshot(1, "ready", 1, 1, [First], null, ManagedAbsent));
	await Tick();
	expect(f.apply).toHaveBeenLastCalledWith([First], []);
	expect(f.apply).toHaveBeenCalledTimes(2);
	expect(f.notify.mock.calls.map(([options]) => (options as { caption?: string }).caption))
		.not.toContain("C# r0");
	f.observer.SetProject();
});

it("uses the dedicated C# compile observer once when both host endpoints exist", async () => {
	const f = Fixture();
	const compile = new CSEditorCompileStatus(f.notify, f.report);
	let managed = ManagedSnapshot("building", 1, 0, []);
	const host = {
		...f.host,
		ReadGameCompileStatus: async () => ({
			server: 1,
			status: {
				state: managed.state, revision: managed.revision, completed: managed.completed,
				successful: managed.successful, error: managed.error,
			},
		}),
	};
	const update = (snapshot: FManagedComponentCatalogSnapshot): void => {
		managed = snapshot;
		f.Set(Snapshot(1, "ready", 1, 1, [First], null, managed));
	};
	update(managed);
	compile.SetProject("Moon", host);
	f.observer.SetProject("Moon", host);
	await Tick(0);
	expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
		message: "Compiling C# scripts…", spinner: true,
	}));
	update(ManagedSnapshot("ready", 1, 1, [ManagedFirst]));
	await Tick();
	const messages = () => f.notify.mock.calls.map(([options]) =>
		(options as { message: string }).message);
	// Independent status polls may deliver the two terminal notices in either order.
	expect(messages()[0]).toBe("Compiling C# scripts…");
	expect(messages().slice(1).sort()).toEqual([
		"C# scripts compiled", "Project component catalog applied",
	]);
	expect(f.notify).toHaveBeenCalledWith(expect.objectContaining({
		message: "Project component catalog applied", caption: "C# r1",
	}));
	expect(f.apply).toHaveBeenLastCalledWith([First], [ManagedFirst]);
	update(ManagedSnapshot("failed", 2, 1, [ManagedFirst], "compile failed"));
	await Tick();
	expect(messages().filter(message => message === "C# compilation failed")).toHaveLength(1);
	expect(f.report.mock.calls.filter(([message]) => message === "C# compilation failed"))
		.toEqual([["C# compilation failed", "compile failed"]]);
	expect(f.apply).toHaveBeenLastCalledWith([First], [ManagedFirst]);
	compile.SetProject();
	f.observer.SetProject();
});

it("coalesces repeated managed build and failure snapshots and rejects stale revisions", async () => {
	const f = Fixture();
	const update = (managed: FManagedComponentCatalogSnapshot): void => {
		f.Set(Snapshot(1, "ready", 1, 1, [First], null, managed));
	};
	update(ManagedSnapshot("ready", 1, 1, [ManagedFirst]));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	update(ManagedSnapshot("building", 2, 1, [ManagedFirst]));
	await Tick(1000);
	expect(f.notify).toHaveBeenCalledOnce();
	update(ManagedSnapshot("failed", 2, 1, [ManagedFirst]));
	await Tick(1000);
	expect(f.report).toHaveBeenCalledExactlyOnceWith(
		"C# compilation failed", "The compiler did not provide diagnostics.",
	);
	expect(f.notify).toHaveBeenCalledTimes(2);
	update(ManagedSnapshot("ready", 1, 1, [ManagedSecond]));
	await Tick();
	expect(f.apply).toHaveBeenCalledExactlyOnceWith([First], [ManagedFirst]);
	expect(f.notify).toHaveBeenCalledTimes(2);
	f.observer.SetProject();
});

it("dismisses a managed build indicator when an observed catalog is removed", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst])));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("building", 2, 1, [ManagedFirst])));
	await Tick();
	f.Set(Snapshot(1, "ready", 1, 1, [First], null, ManagedAbsent));
	await Tick();
	expect(f.dismiss).toHaveBeenCalledOnce();
	expect(f.apply).toHaveBeenLastCalledWith([First], []);
	f.observer.SetProject();
});

it("applies managed revisions and reports diagnostics even without a toast service", async () => {
	const apply = vi.fn();
	const report = vi.fn();
	let value = Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("failed", 1, 0, [], "compiler diagnostic"));
	const observer = new CSEditorScriptCatalog(apply, report);
	observer.SetProject("Moon", { ReadGameScriptCatalog: async () => value });
	await Tick(0);
	expect(report).toHaveBeenCalledExactlyOnceWith("C# compilation failed", "compiler diagnostic");
	value = Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 2, 2, [ManagedFirst]));
	await Tick();
	expect(apply).toHaveBeenLastCalledWith([First], [ManagedFirst]);
	observer.SetProject();
});

it("dismisses a superseded managed notification and keeps the current handle", async () => {
	const f = Fixture();
	const oldDismiss = vi.fn();
	let finish!: (dismiss: () => void) => void;
	f.notify.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("building", 1, 0, [])));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("failed", 1, 0, [], "invalid")));
	await Tick();
	finish(oldDismiss);
	await Tick(0);
	expect(oldDismiss).toHaveBeenCalledOnce();
	expect(f.dismiss).not.toHaveBeenCalled();
	f.observer.SetProject();
	expect(f.dismiss).toHaveBeenCalledOnce();
});

it("retains managed diagnostics when notification creation fails", async () => {
	const f = Fixture();
	f.notify.mockRejectedValueOnce(new Error("managed notification failed"));
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("failed", 1, 0, [], "compiler diagnostic")));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report.mock.calls).toEqual([
		["C# compilation failed", "compiler diagnostic"],
		["Could not show C# compilation notification", "Error: managed notification failed"],
	]);
	f.observer.SetProject();
});

it("reports an applied notification failure without undoing the applied metadata", async () => {
	const f = Fixture();
	f.Set(Snapshot(1, "ready", 1, 1, [First]));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.notify.mockResolvedValueOnce(f.dismiss);
	f.notify.mockRejectedValueOnce(new Error("applied notification failed"));
	f.Set(Snapshot(1, "ready", 2, 2, [Second]));
	await Tick();
	expect(f.report).toHaveBeenCalledExactlyOnceWith(
		"Could not show component catalog notification", "Error: applied notification failed",
	);
	expect(f.apply).toHaveBeenLastCalledWith([Second]);
	f.observer.ApplyPending();
	expect(f.apply).toHaveBeenCalledTimes(2);
	f.observer.SetProject();
});

it("ignores obsolete managed and applied notification failures after disposal", async () => {
	const f = Fixture();
	let failManaged!: (error: Error) => void;
	let failApplied!: (error: Error) => void;
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst])));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.notify.mockImplementationOnce(() => new Promise((_resolve, reject) => {
		failManaged = reject;
	}));
	f.notify.mockImplementationOnce(() => new Promise((_resolve, reject) => {
		failApplied = reject;
	}));
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 2, 2, [ManagedSecond])));
	await Tick();
	f.observer.SetProject();
	failManaged(new Error("closed"));
	failApplied(new Error("closed"));
	await Tick(0);
	expect(f.report).not.toHaveBeenCalled();
});

it("can apply pending metadata after an initial consumer error without inventing a build event", async () => {
	const f = Fixture();
	f.observer.ApplyPending();
	expect(f.apply).not.toHaveBeenCalled();
	f.apply.mockImplementationOnce(() => { throw new Error("consumer not ready"); });
	f.Set(Snapshot(1, "ready", 1, 1, [First], null,
		ManagedSnapshot("ready", 1, 1, [ManagedFirst])));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report).toHaveBeenCalledExactlyOnceWith(
		"Project component catalog unavailable", "Error: consumer not ready",
	);
	f.observer.ApplyPending();
	expect(f.apply).toHaveBeenLastCalledWith([First], [ManagedFirst]);
	expect(f.notify).not.toHaveBeenCalled();
	f.observer.SetProject();
});

it.each(["Stop", "project change"])("discards an in-flight Play refresh after %s", async (cancel) => {
	const ready = Snapshot(1, "ready", 1, 1, [], null, ManagedSnapshot("ready", 1, 1, [ManagedFirst]));
	let finish!: (value: FGameScriptCatalogSnapshot) => void;
	const read = vi.fn<() => Promise<FGameScriptCatalogSnapshot | null>>()
		.mockResolvedValue(null)
		.mockImplementationOnce(() => Promise.resolve(null))
		.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
	const apply = vi.fn();
	const catalog = new CSEditorScriptCatalog(apply, vi.fn(), () => false);
	const controller = new AbortController();
	catalog.SetProject("/Moon/Moon.cseproject", { ReadGameScriptCatalog: read });
	try {
		const refresh = catalog.RefreshForPlay(controller.signal);
		if (cancel === "Stop") controller.abort();
		else catalog.SetProject("/Sun/Sun.cseproject", { ReadGameScriptCatalog: async () => null });
		apply.mockClear();
		finish(ready);
		await refresh;
		expect(apply).not.toHaveBeenCalled();
	} finally {
		catalog.SetProject();
	}
});
