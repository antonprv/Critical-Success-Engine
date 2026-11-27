// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EncodeTrace, type FCseTraceFile } from "@cse/core/Engine/Diagnostics/CseTrace";
import { ETraceKind, TraceStride, type FThreadTrace } from "@cse/core/Engine/Diagnostics/Trace";
import { Application, ProgramLook, StartProgram, type ProgramNative } from "@cse/program";
import type {
	DataGridController, FrameTrackController, LabelController, LineChartController, MenuController, StatusBarController, TimingViewController, CSUiDocument, UiManifest, WindowController,
} from "@cse/ui";
import { ToolThemeIndex, WindowState } from "@cse/ui";
import { DarkTheme, ProfilerForm, Themes, Views } from "../Source/ProfilerForm";
import { ErrorTrace, TestMap as SourceMap } from "./Fixtures";
import {
	CollectedRows, DropRows, GcRows, LeakRows, Markers, Megabytes, MemorySeries, OpenTrace, StallRows, SummaryText, TimerRows,
} from "../Source/ProfilerModel";

const Content = join(__dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((d) => [d.Path, readFileSync(join(Content, d.Path), "utf8")]));

/** A thread's trace from [kind, name, start (ms after 1000), value] rows. */
function Thread(thread: string, rows: [ETraceKind, string, number, number][]): FThreadTrace {
	const names: string[] = [];
	const events = new Float64Array(rows.length * TraceStride);
	rows.forEach(([kind, name, start, value], i) => {
		if (!names.includes(name)) names.push(name);
		events.set([kind, names.indexOf(name), 1000 + start, value], i * TraceStride);
	});
	return { Thread: thread, Names: names, Events: events, Truncated: false };
}

/** A recording: 200 frames (two slow), the logic's work and a wait, the heap growing on, a collection. */
function Trace(truncated = false): FCseTraceFile {
	const frames: [ETraceKind, string, number, number][] = Array.from({ length: 200 }, (_, i) => [ETraceKind.Frame, "Frame", i * 2, i === 50 ? 30 : i === 120 ? 12 : 2]);
	const heap: [ETraceKind, string, number, number][] = Array.from({ length: 8 }, (_, i) => [ETraceKind.Counter, "Memory.JsHeapUsed", i * 50, (10 + i) * 1024 * 1024]);
	const render = Thread("Render", [...frames, [ETraceKind.Span, "render", 100, 25]]);
	return {
		Format: 1, Kind: "csetrace", Title: "Coin Hunt", Started: 1000, Ended: 1400,
		Threads: [Thread("GameLogic", [[ETraceKind.Span, "logic", 0, 1], [ETraceKind.Span, "csharp", 0.1, 0.4], [ETraceKind.Wait, "Physics", 100, 20], ...heap]), { ...render, Truncated: truncated }],
		Bookmarks: [{ At: 1300, Name: "Boss" }],
		Host: { Gc: [{ Thread: "Render", Start: 1105, Ms: 9, Kind: "Major", HeapBefore: 9 * 1024 * 1024, HeapAfter: 4 * 1024 * 1024 }], Collected: [{ Thread: "Render", Site: "Tick RenderWorker:10", Bytes: 2048, Count: 4 }] },
	};
}

class MemoryBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _start: Record<string, unknown> = {}) {}
	public async Load(): Promise<Record<string, never>> { return { ...this._start } as Record<string, never>; }
	public async Write(): Promise<void> { /* kept by the storage */ }
	public async Remove(): Promise<void> { /* kept by the storage */ }
}

class Probe extends ProfilerForm {
	public static Last: Probe;
	public override OnConstruct(): void {
		Probe.Last = this;
		super.OnConstruct();
	}
}

function Click(doc: CSUiDocument, id: string): void {
	doc.Controller<MenuController>("Menu").Invoke(id);
}

async function Open(options: { start?: string[]; files?: Record<string, Uint8Array>; picked?: string[]; settings?: Record<string, unknown>; folders?: Record<string, Record<string, string>>; } = {}) {
	let reopen: (files: string[]) => void = () => undefined;
	const files = options.files ?? {};
	const native = {
		Args: vi.fn(async () => []),
		StartFiles: vi.fn(async () => options.start ?? []),
		OpenDialog: vi.fn(async () => options.picked ?? []),
		SaveDialog: vi.fn(async () => null),
		ReadText: vi.fn(async () => ""),
		ReadBytes: vi.fn(async (path: string) => {
			const bytes = files[path];
			if (!bytes) throw new Error(`no ${path}`);
			return bytes;
		}),
		WriteText: vi.fn(async () => undefined),
		SetTitle: vi.fn(async () => undefined),
		OnOpenFiles: vi.fn((listener: (opened: string[]) => void) => {
			reopen = listener;
			return () => undefined;
		}),
		ProjectOf: vi.fn(async () => null),
		Files: {
			List: vi.fn(async (folder: string) => Object.keys(options.folders?.[folder] ?? {}).map((path) => ({ Path: path, Folder: !path.includes(".") }))),
			ReadText: vi.fn(async (folder: string, path: string) => options.folders?.[folder]?.[path] ?? null),
		} as unknown as ProgramNative["Files"],
		Quit: vi.fn(async () => undefined),
	};
	const mount = document.createElement("div");
	document.body.append(mount);
	const app = await StartProgram(mount, {
		Name: "Profiler", Manifest, Documents, Native: native, Storage: new MemoryBackend(options.settings ?? {}),
		Main: async () => { await Application.Run(Probe, "Profiler"); },
	});
	await flushPromises();
	return { form: Probe.Last, doc: Application.Host.Manager.Get("Profiler")!, native, reopen: (opened: string[]) => reopen(opened), unmount: () => app.unmount() };
}

const Status = (doc: CSUiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
const Fire = (doc: CSUiDocument, name: string, event: string, ...args: unknown[]) => (doc.Controller<{ Events: { Emit(event: string, ...args: unknown[]): void; }; }>(name)).Events.Emit(event, ...args);
const Visible = (doc: CSUiDocument, name: string) => doc.Controller<{ Visible: boolean; }>(name).Visible;

describe("the profiler's model", () => {
	it("turns a recording into the panels' rows, lines and marks", () => {
		const report = OpenTrace(EncodeTrace(Trace(true), false));
		expect(TimerRows(report)[0]!.Cells).toEqual({ Name: "render", Thread: "Render", Count: "1", Total: "25.000", Average: "25.000", Min: "25.000", Max: "25.000" });
		expect(DropRows(report).map((row) => [row.Id, row.Cells["Level"], row.Error ?? false, row.Warning ?? false])).toEqual([["50", "0.1%", true, false], ["120", "1%", false, true]]);
		expect(DropRows(report)[0]!.Cells["Causes"]).toContain("GC Major 9.00 ms on Render");
		expect(DropRows(report)[1]!.Cells["Causes"]).toBe("-");
		expect(StallRows(report)[0]!.Cells).toEqual({ Thread: "GameLogic", At: "100.000", Ms: "20.000", Reason: "Physics" });
		expect(GcRows(report)[0]).toMatchObject({ Cells: { Kind: "Major", Before: "9.00", After: "4.00", Freed: "5.00" }, Warning: true });
		expect(CollectedRows(report)[0]!.Cells).toEqual({ Thread: "Render", Site: "Tick RenderWorker:10", KB: "2.0", Samples: "4" });
		expect(LeakRows(report)[0]!.Cells).toMatchObject({ Name: "Memory.JsHeapUsed", From: "10.00 MB", To: "16.00 MB" });
		expect(MemorySeries(report).map((series) => series.Name)).toEqual(["GameLogic Memory.JsHeapUsed"]);
		expect(Markers(report).map((marker) => marker.Label)).toEqual(["GC Major 9.00 ms (Render)", "Boss", "Frame 50: 30.00 ms"]);
		expect(SummaryText(report)).toMatch(/^Coin Hunt {2}\| {2}0\.4 s {2}\| {2}200 frames .* {2}\| {2}1 leaks {2}\| {2}0 errors {2}\| {2}truncated: Render$/u);
		expect(SummaryText(OpenTrace(EncodeTrace(Trace(), true)))).not.toContain("truncated");
		expect(Megabytes(1024 * 1024)).toBe("1.00");
		const short = OpenTrace(EncodeTrace({ ...Trace(), Host: { Gc: [{ Thread: "Main", Start: 1001, Ms: 1, Kind: "Minor", HeapBefore: 0, HeapAfter: 0 }], Collected: [] } }, false));
		expect(GcRows(short)[0]!.Warning).toBeUndefined();
		const counts = OpenTrace(EncodeTrace({ ...Trace(), Threads: [Thread("Render", Array.from({ length: 8 }, (_, i) => [ETraceKind.Counter, "Gpu.textures", i * 50, i + 1]))] }, false));
		expect(LeakRows(counts)[0]!.Cells).toMatchObject({ From: "1", To: "7", PerSecond: expect.stringMatching(/^\d+\.\d\d$/u) });
	});
});

describe("the profiler's window: errors", () => {
	afterEach(() => {
		document.body.replaceChildren();
	});

	it("lists the errors, and reads their stacks through a build's symbols", async () => {
		const trace = ErrorTrace();
		trace.Threads.push({ Thread: "Physics", Names: ["C# Physics:Step (double)"], Events: Float64Array.of(ETraceKind.Span, 0, 1010, 2), Truncated: false });
		const map = JSON.parse(SourceMap());
		map.sources.push("Source/Physics.cs");
		map.x_cseManaged = [{ Name: "Physics:Step", Parameters: 1, Source: map.sources.length - 1, Line: 12, Column: 3 }];
		const { doc, form, native, unmount } = await Open({
			start: ["C:/e.csetrace"],
			files: { "C:/e.csetrace": EncodeTrace(trace, true) },
			folders: { "C:/Game/Binaries/Web/Test.Symbols": { "assets": "", "assets/1a2b.js.map": JSON.stringify(map), "assets/notes.txt": "" } },
		});
		const errors = doc.Controller<DataGridController>("Errors");
		expect(errors.Rows[0]!.Cells["Where"]).toContain("1a2b.js:1:200");
		Click(doc, "view-4");
		expect(Visible(doc, "Errors")).toBe(true);
		// cancelled: nothing changes
		Click(doc, "symbols");
		await flushPromises();
		expect(form.Symbols.Count).toBe(0);
		native.OpenDialog.mockResolvedValueOnce(["C:/Game/Binaries/Web/Test.Symbols"]);
		Click(doc, "symbols");
		await flushPromises();
		expect(native.OpenDialog).toHaveBeenLastCalledWith({ Title: "The build's symbols (its .Symbols folder)", Folder: true });
		expect(form.Symbols.Count).toBe(1);
		expect(Status(doc)).toBe("1 source maps from C:/Game/Binaries/Web/Test.Symbols");
		expect(errors.Rows[0]!.Cells["Where"]).toMatch(/^Tick \(Source\/Modules\/CSRender\/CsrWorkerScene\.ts:42:5\)/u);
		expect(doc.Controller<DataGridController>("Timers").Rows[0]!.Cells["Name"]).toContain("Source/Physics.cs:12:3");
		Fire(doc, "Timers", "selection-change", ["Physics\u0000C# Physics:Step (double)"]);
		expect(Status(doc)).toContain("C# Physics:Step (double) (Source/Physics.cs:12:3)");
		Fire(doc, "Errors", "activate", "0");
		unmount();
		// symbols before any trace
		const early = await Open({ folders: { "C:/S": { "a.js.map": SourceMap() } } });
		early.native.OpenDialog.mockResolvedValueOnce(["C:/S"]);
		Click(early.doc, "symbols");
		await flushPromises();
		expect(early.form.Symbols.Count).toBe(1);
		early.unmount();
	});
});

describe("the profiler's window", () => {
	afterEach(() => {
		document.body.replaceChildren();
	});

	it("shows only sampled CPU overlapping the selected frame", async () => {
		const trace = Trace();
		trace.Host!.Clock = { TraceUs: 1000000, EpochMs: 1000 };
		trace.Host!.Cpu = [{ Thread: "Render", Profile: { startTime: 1000000, endTime: 1004000, nodes: [{ id: 1, callFrame: { functionName: "Loop", url: "x.js", lineNumber: 0, columnNumber: 0 }, children: [2, 3] }, { id: 2, callFrame: { functionName: "Draw", url: "x.js", lineNumber: 1, columnNumber: 0 } }, { id: 3, callFrame: { functionName: "", url: "", lineNumber: 0, columnNumber: 0 } }], samples: [2, 2, 3, 3], timeDeltas: [0, 1000, 1000, 1000] } }];
		const { doc, unmount } = await Open({ start: ["C:/cpu.csetrace"], files: { "C:/cpu.csetrace": EncodeTrace(trace, true) } });
		Click(doc, "layout-cpu");
		Fire(doc, "Frames", "select", 0);
		expect(Status(doc)).toContain("Frame 0: sampled CPU");
		expect(doc.Controller<DataGridController>("Cpu").Rows.map((row) => row.Cells["Function"])).toEqual(["Loop", "│ Draw"]);
		Fire(doc, "Frames", "select", 50);
		expect(Status(doc)).toContain("no CPU samples overlap");
		Click(doc, "cpu-all");
		expect(Status(doc)).toBe("CPU: sampled over the whole trace");
		expect(doc.Controller<DataGridController>("Cpu").Rows.map((row) => row.Cells["Function"])).toContain("│ (anonymous)");
		Fire(doc, "Cpu", "selection-change", ["Render:1"]);
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("Draw");
		Fire(doc, "Cpu", "selection-change", ["Render:3"]);
		expect(doc.Controller<WindowController>("CallersWindow").Title).toBe("Callers — (anonymous)");
		Fire(doc, "Cpu", "selection-change", ["Render:2"]);
		expect(doc.Controller<DataGridController>("Callers").Rows[0]!.Cells["Name"]).toBe("Loop");
		Click(doc, "stack");
		expect(Status(doc)).toBe("Loop  >  Draw");
		expect(Visible(doc, "Cpu")).toBe(true);
		Fire(doc, "Cpu", "activate", "Render:2");
		expect(Status(doc)).toContain("CPU: tree under");
		expect(doc.Controller<DataGridController>("Cpu").Rows.map((row) => row.Cells["Function"])).toEqual(["Draw"]);
		const details = doc.Controller<WindowController>("DetailsWindow");
		details.Minimize();
		Click(doc, "layout-insights");
		expect(details.State).toBe(WindowState.Normal);
		details.Maximize({ Width: 400, Height: 200 });
		Click(doc, "layout-insights");
		expect(details.State).toBe(WindowState.Normal);
		Fire(doc, "Cpu", "selection-change", ["Render:99"]);
		expect(doc.Controller<WindowController>("CallersWindow").Title).toBe("Callers");
		Click(doc, "stack");
		Fire(doc, "Timers", "selection-change", []);
		Fire(doc, "Cpu", "selection-change", []);
		Fire(doc, "Timers", "activate", "nocolon");
		unmount();
	});

	it("starts dark with its themes and panels; switching either takes effect", async () => {
		const { doc, unmount } = await Open();
		Click(doc, "cpu-all");
		expect(Status(doc)).toBe("Ready");
		expect(doc.Controller<MenuController>("Menu").Find("file")!.Label).toBe("&File");
		expect(doc.Controller<MenuController>("Menu").Find("layout")!.Label).toBe("&View");
		expect(doc.Controller<MenuController>("Menu").Find("open")!.Shortcut).toBe("Ctrl+O");
		expect(doc.PressHotkey("Ctrl+O")).toBe(true);
		expect(doc.Controller<MenuController>("Menu").Find("theme")!.Items!.map((item) => item.Label)).toEqual(Themes.map((t) => t.Label));
		expect(ProgramLook()).toMatchObject(Themes[DarkTheme]!.Theme);
		expect(doc.Controller<MenuController>("Menu").Find("panel")!.Items!.map((item) => item.Label)).toEqual(Views.map((v) => v.Label));
		expect([Visible(doc, "Drops"), Visible(doc, "Gc"), Visible(doc, "Memory")]).toEqual([true, false, false]);
		Click(doc, "view-3");
		expect([Visible(doc, "Drops"), Visible(doc, "Memory"), Visible(doc, "Leaks")]).toEqual([false, true, true]);
		Click(doc, "theme-3");
		expect(ProgramLook()).toMatchObject(Themes[3]!.Theme);
		expect(Status(doc)).toBe(Themes[3]!.Label);
		unmount();
		const kept = await Open({ settings: { "Profiler.Theme": 4 } });
		expect(ProgramLook()).toMatchObject(Themes[ToolThemeIndex(4)]!.Theme);
		kept.unmount();
		const named = await Open({ settings: { "Profiler.Theme": "Windows XP (Blue)" } });
		expect(ProgramLook()).toMatchObject(Themes.find((theme) => theme.Label === "Windows XP (Blue)")!.Theme);
		named.unmount();
		const unknown = await Open({ settings: { "Profiler.Theme": 99 } });
		expect(ProgramLook()).toMatchObject(Themes[DarkTheme]!.Theme);
		unknown.unmount();
	});

	it("opens a trace from the dialog and fills every panel; clicks show what was clicked in the timing view", async () => {
		const bytes = EncodeTrace(Trace(), true);
		const { doc, form, native, unmount } = await Open({ files: { "C:/t.csetrace": bytes }, picked: ["C:/t.csetrace"] });
		Click(doc, "open");
		await flushPromises();
		expect(native.OpenDialog).toHaveBeenCalledWith({ Title: "Open a profiler trace", Filters: [{ Name: "Profiler trace", Extensions: ["csetrace"] }] });
		expect(form.File).toBe("C:/t.csetrace");
		expect(native.SetTitle).toHaveBeenLastCalledWith("Profiler - C:/t.csetrace");
		expect(Status(doc)).toBe("C:/t.csetrace: 2 frame drops, 1 collections, 1 leaks");
		expect(doc.Controller<FrameTrackController>("Frames").Frames).toHaveLength(200);
		expect(doc.Controller<LabelController>("Summary").Label).toMatch(/^Coin Hunt/u);
		const timing = doc.Controller<TimingViewController>("Timing");
		expect(timing.Tracks.map((track) => [track.Thread, track.Rows])).toEqual([["GameLogic", 2], ["Render", 1]]);
		Click(doc, "drill");
		for (const grid of ["Timers", "Drops", "Stalls", "Gc", "Collected", "Leaks"]) expect(doc.Controller<DataGridController>(grid).Rows.length, grid).toBeGreaterThan(0);
		// a frame of the track, a drop, a stall, a collection: shown in the timing view, the memory chart follows it
		Fire(doc, "Frames", "select", 50);
		expect([timing.From, timing.To]).toEqual([85, 145]);
		expect(doc.Controller<LineChartController>("Memory").To).toBe(145);
		Fire(doc, "Drops", "activate", "120");
		expect(timing.From).toBe(234);
		Fire(doc, "Stalls", "activate", "0");
		expect(timing.From).toBe(90);
		Fire(doc, "Gc", "activate", "0");
		expect(timing.From).toBeCloseTo(100.5);
		timing.Select(1, 0);
		expect(Status(doc)).toBe("render: 25.000 ms at 100.000 ms");
		Fire(doc, "Timers", "activate", "GameLogic\u0000logic");
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("csharp");
		Fire(doc, "Callees", "activate", "GameLogic\u0000csharp");
		expect(doc.Controller<DataGridController>("Callers").Rows[0]!.Cells["Name"]).toBe("logic");
		Fire(doc, "Callers", "activate", "GameLogic\u0000logic");
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("csharp");
		Click(doc, "drill");
		expect(timing.From).toBeLessThanOrEqual(0.1);
		timing.SetView(1000, 1001);
		Fire(doc, "Timers", "selection-change", ["GameLogic\u0000logic"]);
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("csharp");
		Fire(doc, "Timers", "activate", "Render\u0000render");
		expect(doc.Controller<DataGridController>("Callees").Rows).toEqual([]);
		Fire(doc, "Timers", "activate", "GameLogic\u0000missing");
		Fire(doc, "Timers", "activate", "GameLogic\u0000logic");
		Fire(doc, "Frames", "select", 50);
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("csharp");
		Click(doc, "drill");
		const frames = doc.Controller<WindowController>("FramesWindow");
		Click(doc, "layout-timing");
		expect(doc.Controller<WindowController>("DetailsWindow").Visible).toBe(false);
		const workspaceNames: string[] = [];
		type NamedNode = { Name: string; Children?: NamedNode[]; };
		const walk = (node: NamedNode): void => {
			workspaceNames.push(node.Name);
			for (const child of node.Children ?? []) walk(child);
		};
		walk(doc.Find("Workspace")!.Node);
		expect(workspaceNames).not.toContain("DetailsWindow");
		expect(workspaceNames).not.toContain("Body");
		Click(doc, "win-DetailsWindow");
		expect(doc.Controller<WindowController>("DetailsWindow").Visible).toBe(true);
		Click(doc, "win-DetailsWindow");
		expect(doc.Controller<WindowController>("DetailsWindow").Visible).toBe(false);
		Click(doc, "layout-cpu");
		expect(Visible(doc, "Cpu")).toBe(true);
		expect(doc.Controller<WindowController>("TimersWindow").Visible).toBe(false);
		Click(doc, "layout-memory");
		expect(Visible(doc, "Memory")).toBe(true);
		expect(doc.Controller<WindowController>("CallersWindow").Visible).toBe(false);
		Click(doc, "layout-insights");
		expect(doc.Controller<WindowController>("CallersWindow").Visible).toBe(true);
		expect(doc.Find("Workspace")!.Node.Type).toBe("split");
		Click(doc, "win-TimersWindow");
		expect(doc.Controller<WindowController>("TimersWindow").Visible).toBe(false);
		Click(doc, "win-TimersWindow");
		expect(doc.Controller<WindowController>("TimersWindow").Visible).toBe(true);
		doc.Controller<MenuController>("Menu").Items.push({ Id: "nope", Label: "Nope" });
		doc.Controller<MenuController>("Menu").Find("layout")!.Items!.push({ Id: "layout-other", Label: "Other" });
		Click(doc, "nope");
		Click(doc, "layout-other");
		Click(doc, "win-FramesWindow");
		expect(frames.Visible).toBe(false);
		Click(doc, "win-FramesWindow");
		expect(frames.Visible).toBe(true);
		unmount();
	});

	it("clears window menu checks when a panel closes and floating uses the desktop", async () => {
		const bytes = EncodeTrace(Trace(), true);
		const { doc, unmount } = await Open({ files: { "C:/t.csetrace": bytes }, picked: ["C:/t.csetrace"] });
		const menu = doc.Controller<MenuController>("Menu");
		Click(doc, "open");
		await flushPromises();
		if (!menu.Find("win-DetailsWindow")!.Checked) Click(doc, "win-DetailsWindow");
		expect(menu.Find("win-DetailsWindow")!.Checked).toBe(true);
		expect(doc.Controller<WindowController>("DetailsWindow").RequestClose()).toBe(false);
		await flushPromises();
		expect(menu.Find("win-DetailsWindow")!.Checked).toBe(false);
		Click(doc, "layout-float");
		expect(doc.Find("Workspace")!.Node.Type).toBe("desktop");
		expect(Visible(doc, "TabDrops")).toBe(true);
		expect(Visible(doc, "TabCpu")).toBe(true);
		Fire(doc, "TabDrops", "click");
		Fire(doc, "TabCpu", "click");
		expect(Visible(doc, "Cpu")).toBe(true);
		unmount();
	});

	it("reopens closed panels and rebuilds a workspace without a child list", async () => {
		const { doc, form, unmount } = await Open();
		const timers = doc.Controller<WindowController>("TimersWindow");
		(timers as unknown as { _closed: boolean })._closed = true;
		timers.SetVisible(false);
		Click(doc, "layout-insights");
		expect(timers.Visible).toBe(true);
		const callers = doc.Controller<WindowController>("CallersWindow");
		(callers as unknown as { _closed: boolean })._closed = true;
		callers.SetVisible(false);
		doc.Controller<MenuController>("Menu").Find("win-CallersWindow")!.Checked = false;
		Click(doc, "win-CallersWindow");
		expect(callers.Visible).toBe(true);
		Click(doc, "win-CallersWindow");
		(form as unknown as { InTree(name: string): boolean }).InTree = () => false;
		const workspace = doc.Find("Workspace")!.Node;
		delete workspace.Children;
		Click(doc, "win-CallersWindow");
		await flushPromises();
		expect(doc.Find("Workspace")!.Node.Children?.some((child) => child.Name === "CallersWindow")).toBe(true);
		unmount();
	});

	it("reports when frame CPU is unavailable and restores timers after CPU refresh", async () => {
		const trace = Trace();
		delete trace.Host!.Clock;
		delete trace.Host!.Cpu;
		const { doc, unmount } = await Open({ start: ["C:/nocpu.csetrace"], files: { "C:/nocpu.csetrace": EncodeTrace(trace, true) } });
		Click(doc, "layout-cpu");
		Fire(doc, "Frames", "select", 0);
		expect(Status(doc)).toContain("Frame CPU unavailable");
		Fire(doc, "Timers", "selection-change", ["GameLogic\u0000logic"]);
		Click(doc, "cpu-all");
		expect(doc.Controller<DataGridController>("Callees").Rows[0]!.Cells["Name"]).toBe("csharp");
		unmount();
	});

	it("opens the trace it was started with, and one handed over later; says what it cannot open", async () => {
		const bytes = EncodeTrace(Trace(), false);
		const { form, doc, native, reopen, unmount } = await Open({ start: ["notes.txt", "C:/a.csetrace"], files: { "C:/a.csetrace": bytes, "C:/b.CSETRACE": bytes, "C:/bad.csetrace": new TextEncoder().encode("{\"Kind\":\"x\"}") } });
		expect(form.File).toBe("C:/a.csetrace");
		reopen(["readme.md"]);
		reopen(["C:/b.CSETRACE"]);
		await flushPromises();
		expect(form.File).toBe("C:/b.CSETRACE");
		reopen(["C:/bad.csetrace"]);
		await flushPromises();
		expect(Status(doc)).toBe("Could not open: not a profiler trace (.csetrace)");
		reopen(["C:/missing.csetrace"]);
		await flushPromises();
		expect(Status(doc)).toBe("Could not open: no C:/missing.csetrace");
		// the dialog cancelled: nothing opens
		Click(doc, "open");
		await flushPromises();
		expect(native.ReadBytes).toHaveBeenCalledTimes(4);
		unmount();
		const empty = await Open();
		expect(empty.form.File).toBeNull();
		Fire(empty.doc, "Timing", "view", 0, 1);
		Fire(empty.doc, "Timers", "selection-change", ["GameLogic\u0000logic"]);
		Fire(empty.doc, "Timers", "activate", "GameLogic\u0000logic");
		Fire(empty.doc, "Callers", "activate", "GameLogic\u0000logic");
		Fire(empty.doc, "Callees", "activate", "GameLogic\u0000csharp");
		Click(empty.doc, "stack");
		Click(empty.doc, "drill");
		empty.unmount();
	});
});
