// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CpuCallees, CpuCallers, CpuFrame, CpuSubtree, TimerRelations, TimersInRange, type CpuTreeNode, type TraceReport,
} from "@cse/core/Engine/Diagnostics/TraceAnalysis";
import { Form, SetProgramTheme, type ProgramTheme } from "@cse/program";
import {
	CoupleDockEdges, DefaultToolThemeIndex, ToolThemeIndex, ToolThemes, WindowState, type DataGridController,
	type FrameTrackController, type LabelController, type LineChartController, type MenuController, type MenuItem,
	type StatusBarController, type TimingViewController, type WindowController,
} from "@cse/ui";
import {
	CollectedRows, CpuRows, DropRows, ErrorRows, GcRows, LeakRows, Markers, MemorySeries, OpenTrace, RelatedRows, StallRows, SummaryText, TimerRows,
} from "./ProfilerModel";
import { SymbolTable } from "./Symbols";

export const Themes: { Label: string; Theme: ProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

export const DarkTheme = DefaultToolThemeIndex;

/** The lower panel's views (the ViewBox), each with the widgets it shows. */
export const Views: { Label: string; Widgets: string[]; }[] = [
	{ Label: "Frame drops (1% / 0.1%)", Widgets: ["Drops"] },
	{ Label: "Thread stalls", Widgets: ["Stalls"] },
	{ Label: "Garbage collection", Widgets: ["Gc", "Collected"] },
	{ Label: "Memory and leaks", Widgets: ["Memory", "Leaks"] },
	{ Label: "Errors", Widgets: ["Errors"] },
	{ Label: "CPU call tree (sampled)", Widgets: ["Cpu"] },
];

export const TraceFilters = [{ Name: "Profiler trace", Extensions: ["csetrace"] }];

const Panels = ["FramesWindow", "TimingWindow", "TimersWindow", "CallersWindow", "CalleesWindow", "DetailsWindow"] as const;

/** A panel's place in a docked layout, as fractions of the workspace. A zero size hides it. */
interface Fraction { x: number; y: number; w: number; h: number; }
const Hide: Fraction = { x: 0, y: 0, w: 0, h: 0 };
const Layouts: Record<string, Record<string, Fraction> | null> = {
	insights: {
		FramesWindow: { x: 0, y: 0, w: 1, h: 0.14 },
		TimingWindow: { x: 0, y: 0.14, w: 0.58, h: 0.48 },
		TimersWindow: { x: 0.58, y: 0.14, w: 0.42, h: 0.24 },
		CallersWindow: { x: 0.58, y: 0.38, w: 0.21, h: 0.24 },
		CalleesWindow: { x: 0.79, y: 0.38, w: 0.21, h: 0.24 },
		DetailsWindow: { x: 0, y: 0.62, w: 1, h: 0.38 },
	},
	timing: {
		FramesWindow: { x: 0, y: 0, w: 1, h: 0.12 },
		TimingWindow: { x: 0, y: 0.12, w: 0.68, h: 0.88 },
		TimersWindow: { x: 0.68, y: 0.12, w: 0.32, h: 0.5 },
		CallersWindow: { x: 0.68, y: 0.62, w: 0.16, h: 0.38 },
		CalleesWindow: { x: 0.84, y: 0.62, w: 0.16, h: 0.38 },
		DetailsWindow: Hide,
	},
	cpu: {
		FramesWindow: { x: 0, y: 0, w: 1, h: 0.12 },
		TimingWindow: { x: 0, y: 0.12, w: 0.4, h: 0.4 },
		TimersWindow: Hide,
		CallersWindow: { x: 0, y: 0.52, w: 0.4, h: 0.48 },
		CalleesWindow: { x: 0.4, y: 0.67, w: 0.6, h: 0.33 },
		DetailsWindow: { x: 0.4, y: 0.12, w: 0.6, h: 0.55 },
	},
	memory: {
		FramesWindow: { x: 0, y: 0, w: 1, h: 0.12 },
		TimingWindow: { x: 0.68, y: 0.12, w: 0.32, h: 0.46 },
		TimersWindow: { x: 0.68, y: 0.58, w: 0.32, h: 0.42 },
		CallersWindow: Hide,
		CalleesWindow: Hide,
		DetailsWindow: { x: 0, y: 0.12, w: 0.68, h: 0.88 },
	},
	free: null,
};

const LayoutChoices = [
	{ Id: "insights", Label: "&Insights" },
	{ Id: "timing", Label: "&Timing" },
	{ Id: "cpu", Label: "&CPU" },
	{ Id: "memory", Label: "&Memory" },
	{ Id: "free", Label: "&Free windows" },
];

const IsTrace = (path: string): boolean => path.toLowerCase().endsWith(".csetrace");

/**
 * The profiler's window, as Unreal Insights: frames, a timing view whose window
 * of time filters the timers, callers and callees of the selected timer or
 * sampled node, and panels the user can drag.
 */
export class ProfilerForm extends Form {
	public Report: TraceReport | null = null;
	public File: string | null = null;
	/** A Test or Prod build's symbols (Symbols...): its errors' stacks read as written. */
	public Symbols = new SymbolTable();
	private CpuSelection: TraceReport["Cpu"] | null = null;
	private CpuFocus: { Thread: string; Id: number; } | null = null;
	private TimerId: string | null = null;
	private LayoutId = "insights";
	private Fractions: Record<string, Fraction> = {};
	private Applying = false;
	private static Current: ProfilerForm | null = null;
	private static Listening = false;

	private get Menu(): MenuController { return this.Widget<MenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Profiler.Theme", Themes[DarkTheme]!.Label), DarkTheme);
		SetProgramTheme(Themes[theme]!.Theme);
		this.BuildMenu(theme);
		this.ShowView(0);
		this.ChooseLayout("insights");
		this.HookResize();

		this.On("Menu", "invoke", (item) => this.OnMenu(item as MenuItem));
		this.On("Frames", "select", (index) => {
			const frame = this.Report!.Frames[index as number]!;
			this.Timing.Reveal(frame.Start, frame.Ms);
			const cpu = CpuFrame(this.Report!, frame);
			this.CpuSelection = cpu ?? [];
			this.CpuFocus = null;
			this.ShowCpu();
			this.Status(cpu === null ? "Frame CPU unavailable: no confirmed clock or CPU profile"
				: cpu.length === 0 ? `Frame ${frame.Index}: no CPU samples overlap`
					: `Frame ${frame.Index}: sampled CPU over ${frame.Ms.toFixed(3)} ms (coverage may be partial)`);
		});
		this.On("Timing", "select", () => {
			const span = this.Timing.SelectedSpan!;
			this.Status(`${span.Name}: ${span.Ms.toFixed(3)} ms at ${span.Start.toFixed(3)} ms`);
			this.SelectTimer(this.Timing.Tracks[this.Timing.Selected!.Track]!.Thread, span.Name);
		});
		this.On("Timing", "view", () => {
			if (!this.Report) return;
			this.Widget<LineChartController>("Memory").SetView(this.Timing.From, this.Timing.To);
			this.RefreshTimers();
		});
		this.On("Timers", "selection-change", (ids) => {
			const id = (ids as string[])[0];
			if (id) this.SelectTimerId(id);
		});
		this.On("Timers", "activate", (id) => this.OpenTimer(id as string));
		this.On("Callers", "activate", (id) => this.OpenTimer(id as string));
		this.On("Callees", "activate", (id) => this.OpenTimer(id as string));
		this.On("Cpu", "selection-change", (ids) => {
			const id = (ids as string[])[0];
			if (id) this.FocusCpu(id);
		});
		this.On("Cpu", "activate", (id) => {
			this.FocusCpu(id as string);
			this.Drill();
		});
		this.On("Drops", "activate", (id) => this.Widget<FrameTrackController>("Frames").Select(this.Report!.Frames.findIndex((frame) => `${frame.Index}` === id)));
		this.On("Stalls", "activate", (id) => {
			const stall = this.Report!.Stalls[Number(id)]!;
			this.Timing.Reveal(stall.Start, Math.max(stall.Ms, 1));
		});
		this.On("Gc", "activate", (id) => {
			const gc = this.Report!.Gc[Number(id)]!;
			this.Timing.Reveal(gc.Start, Math.max(gc.Ms, 1));
		});
		this.On("Errors", "activate", (id) => {
			const error = this.Report!.Errors[Number(id)]!;
			this.Timing.Reveal(error.At, 1);
		});

		void this.Guard(async () => {
			const start = (await this.Native.StartFiles()).find(IsTrace);
			if (start !== undefined) await this.OpenFile(start);
		});
		this.Native.OnOpenFiles((files) => {
			const trace = files.find(IsTrace);
			if (trace !== undefined) void this.Guard(() => this.OpenFile(trace));
		});
	}

	private get Timing(): TimingViewController { return this.Widget<TimingViewController>("Timing"); }

	/** The lower panel shows one view's widgets and hides the others'. */
	public ShowView(index: number): void {
		Views.forEach((view, i) => {
			for (const widget of view.Widgets) this.Widget<{ SetVisible(visible: boolean): void; }>(widget).SetVisible(i === index);
		});
		for (const item of this.Menu.Find("panel")!.Items!) item.Checked = item.Id === `view-${index}`;
	}

	/** File, Window, Layout and Theme, in place of the old toolbar. */
	private BuildMenu(theme: number): void {
		const windows: MenuItem[] = Panels.map((name) => ({
			Id: `win-${name}`, Label: this.Widget<WindowController>(name).Title, Checkable: true, Checked: true,
		}));
		this.Menu.Items.splice(0, this.Menu.Items.length,
			{ Id: "file", Label: "&File", Items: [
				{ Id: "open", Label: "&Open trace..." },
				{ Id: "symbols", Label: "Load &symbols..." },
			] },
			{ Id: "window", Label: "&Window", Items: [
				...windows,
				{ Id: "sep-window", Label: "", Separator: true },
				{ Id: "cpu-all", Label: "CPU: &whole trace" },
				{ Id: "drill", Label: "Callers / &drill" },
				{ Id: "stack", Label: "Call &stack" },
				{ Id: "sep-views", Label: "", Separator: true },
				{ Id: "panel", Label: "&Details panel", Items: Views.map((view, index) => ({ Id: `view-${index}`, Label: view.Label, Checkable: true, Checked: index === 0 })) },
			] },
			{ Id: "layout", Label: "&Layout", Items: LayoutChoices.map((choice) => ({ Id: `layout-${choice.Id}`, Label: choice.Label, Checkable: true, Checked: choice.Id === "insights" })) },
			{ Id: "theme", Label: "&Theme", Items: Themes.map((entry, index) => ({ Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === theme })) },
		);
		for (const name of Panels) {
			const window = this.Widget<WindowController>(name);
			window.Events.On("move", () => this.HoldDock(window));
			window.Events.On("resize", () => this.OnDock(window));
		}
	}

	private HookResize(): void {
		ProfilerForm.Current = this;
		if (ProfilerForm.Listening) return;
		ProfilerForm.Listening = true;
		window.addEventListener("resize", () => {
			const form = ProfilerForm.Current!;
			if (form.LayoutId !== "free") form.ApplyLayout();
		});
	}

	private OnMenu(item: MenuItem): void {
		if (item.Id === "open") { void this.Guard(() => this.Pick()); return; }
		if (item.Id === "symbols") { void this.Guard(() => this.PickSymbols()); return; }
		if (item.Id === "cpu-all") { this.ShowWholeCpu(); return; }
		if (item.Id === "drill") { this.Drill(); return; }
		if (item.Id === "stack") { this.ShowStack(); return; }
		if (item.Id.startsWith("layout-")) { this.ChooseLayout(item.Id.slice("layout-".length)); return; }
		if (item.Id.startsWith("theme-")) { this.ChooseTheme(Number(item.Id.slice("theme-".length))); return; }
		if (item.Id.startsWith("view-")) { this.ShowView(Number(item.Id.slice("view-".length))); return; }
		if (item.Id.startsWith("win-")) { this.TogglePanel(item); return; }
	}

	private ShowWholeCpu(): void {
		if (!this.Report) return;
		this.CpuSelection = null;
		this.CpuFocus = null;
		this.ShowCpu();
		this.Status("CPU: sampled over the whole trace");
	}

	private ChooseTheme(index: number): void {
		SetProgramTheme(Themes[index]!.Theme);
		this.Settings.Set("Profiler.Theme", Themes[index]!.Label);
		for (const item of this.Menu.Find("theme")!.Items!) item.Checked = item.Id === `theme-${index}`;
	}

	/** A docked preset, or the document's own places (free windows). */
	public ChooseLayout(id: string): void {
		this.LayoutId = id;
		const preset = Layouts[id];
		this.Fractions = preset === null ? {} : { ...preset };
		for (const item of this.Menu.Find("layout")!.Items!) item.Checked = item.Id === `layout-${id}`;
		if (id === "cpu") this.ShowView(5);
		if (id === "memory") this.ShowView(3);
		this.ApplyLayout();
	}

	public ApplyLayout(): void {
		const desktop = document.querySelector('[data-name="Workspace"] .win-desktop');
		if (desktop) desktop.classList.toggle("win-desktop--docked", this.LayoutId !== "free");
		if (this.LayoutId === "free") { this.PlaceFree(); return; }
		const area = this.AreaSize();
		this.Applying = true;
		for (const name of Panels) {
			const rect = this.Fractions[name]!;
			const window = this.Widget<WindowController>(name);
			const show = rect.w > 0 && rect.h > 0;
			if (window.State !== WindowState.Normal) window.Restore();
			window.SetVisible(show);
			if (!show) continue;
			window.MoveTo(Math.round(rect.x * area.w), Math.round(rect.y * area.h));
			window.SetSize(Math.round(rect.w * area.w), Math.round(rect.h * area.h));
		}
		this.Applying = false;
		this.SyncWindowChecks();
	}

	/** Puts every panel back where the document placed it, and shows the taskbar. */
	private PlaceFree(): void {
		this.Applying = true;
		for (const name of Panels) {
			const item = this.Document.Find(name)!;
			const window = item.Controller as WindowController;
			if (window.State !== WindowState.Normal) window.Restore();
			window.SetVisible(true);
			window.MoveTo(item.Node.X, item.Node.Y);
			window.SetSize(item.Node.Width, item.Node.Height);
		}
		this.Applying = false;
		this.SyncWindowChecks();
	}

	private TogglePanel(item: MenuItem): void {
		const name = item.Id.slice("win-".length);
		const window = this.Widget<WindowController>(name);
		if (!item.Checked) { window.SetVisible(false); return; }
		if (this.LayoutId === "free") {
			const node = this.Document.Find(name)!.Node;
			window.SetVisible(true);
			window.MoveTo(node.X, node.Y);
			window.SetSize(node.Width, node.Height);
			return;
		}
		const rect = this.Fractions[name]!;
		if (rect.w * rect.h <= 0) this.Fractions[name] = { x: 0.55, y: 0.55, w: 0.45, h: 0.45 };
		this.ApplyLayout();
	}

	/** A title drag in a docked layout does not slide a panel over its neighbour. */
	private HoldDock(window: WindowController): void {
		if (this.Applying || this.LayoutId === "free" || window.Resizing) return;
		this.ApplyLayout();
	}

	/** A docked edge is a shared seam: the neighbour resizes with it and the pair stays flush. */
	private OnDock(window: WindowController): void {
		if (this.Applying || this.LayoutId === "free" || !window.Resizing) return;
		this.Applying = true;
		CoupleDockEdges(Panels.map((name) => this.Widget<WindowController>(name)), window);
		this.Applying = false;
		this.Capture();
	}

	/** A drag in a docked layout becomes the new fractions, so the next resize keeps it. */
	private Capture(): void {
		const area = this.AreaSize();
		for (const name of Panels) {
			const window = this.Widget<WindowController>(name);
			if (!window.Visible) continue;
			this.Fractions[name] = { x: window.X / area.w, y: window.Y / area.h, w: window.Width / area.w, h: window.Height / area.h };
		}
	}

	private AreaSize(): { w: number; h: number; } {
		const node = this.Document.Find("Workspace")!.Node;
		const area = document.querySelector('[data-name="Workspace"] .win-desktop__area');
		if (area && area.clientWidth > 40 && area.clientHeight > 40) return { w: area.clientWidth, h: area.clientHeight };
		return { w: node.Width, h: node.Height };
	}

	private SyncWindowChecks(): void {
		for (const item of this.Menu.Find("window")!.Items!) {
			if (!item.Id.startsWith("win-")) continue;
			item.Checked = this.Widget<WindowController>(item.Id.slice("win-".length)).Visible;
		}
	}

	public async Pick(): Promise<void> {
		const [file] = await this.Native.OpenDialog({ Title: "Open a profiler trace", Filters: TraceFilters });
		if (file !== undefined) await this.OpenFile(file);
	}

	/** Reads the source maps of a build's symbols folder (<build>.Symbols) and shows the errors through them. */
	public async PickSymbols(): Promise<void> {
		const [folder] = await this.Native.OpenDialog({ Title: "The build's symbols (its .Symbols folder)", Folder: true });
		if (folder === undefined) return;
		const maps = new Map<string, string>();
		for (const entry of await this.Native.Files.List(folder)) {
			if (!entry.Folder && entry.Path.endsWith(".map")) maps.set(entry.Path, (await this.Native.Files.ReadText(folder, entry.Path))!);
		}
		this.Symbols = new SymbolTable(maps);
		if (this.Report) this.Widget<DataGridController>("Errors").SetRows(ErrorRows(this.Report, this.Symbols));
		if (this.Report) this.Widget<DataGridController>("Collected").SetRows(CollectedRows(this.Report, this.Symbols));
		if (this.Report) this.ShowCpu();
		this.Status(`${this.Symbols.Count} source maps from ${folder}`);
	}

	public async OpenFile(file: string): Promise<void> {
		this.Status(`Opening ${file}...`);
		this.ShowReport(OpenTrace(await this.Native.ReadBytes(file)), file);
	}

	/** Fills every view from a report. */
	public ShowReport(report: TraceReport, file: string): void {
		this.Report = report;
		this.CpuSelection = null;
		this.CpuFocus = null;
		this.TimerId = null;
		this.File = file;
		const markers = Markers(report);
		this.Widget<FrameTrackController>("Frames").SetFrames(report.Frames, report.Drops.map((drop) => ({ Index: drop.Frame.Index, Level: drop.Level })));
		this.Timing.SetTracks(report.Threads.map((thread) => ({ Thread: thread.Thread, Rows: Math.max(1, thread.Rows), Spans: thread.Spans })), report.DurationMs, markers);
		const memory = this.Widget<LineChartController>("Memory");
		memory.SetSeries(MemorySeries(report), markers);
		memory.SetView(0, report.DurationMs);
		this.RefreshTimers();
		this.Widget<DataGridController>("Drops").SetRows(DropRows(report));
		this.Widget<DataGridController>("Stalls").SetRows(StallRows(report));
		this.Widget<DataGridController>("Gc").SetRows(GcRows(report));
		this.Widget<DataGridController>("Collected").SetRows(CollectedRows(report, this.Symbols));
		this.ShowCpu();
		this.Widget<DataGridController>("Leaks").SetRows(LeakRows(report));
		this.Widget<DataGridController>("Errors").SetRows(ErrorRows(report, this.Symbols));
		this.Widget<LabelController>("Summary").Label = SummaryText(report);
		void this.Native.SetTitle(`Profiler - ${file}`);
		this.Status(`${file}: ${report.Drops.length} frame drops, ${report.Gc.length} collections, ${report.Leaks.length} leaks`);
	}

	private CpuNodes(): CpuTreeNode[] {
		return this.CpuSelection ?? this.Report!.Cpu;
	}

	private RefreshTimers(): void {
		this.Widget<DataGridController>("Timers").SetRows(TimerRows({ Timers: TimersInRange(this.Report!.Threads, this.Timing.From, this.Timing.To) }));
	}

	private OpenTimer(id: string): void {
		this.RevealTimer(id);
		this.SelectTimerId(id);
	}

	private SelectTimerId(id: string): void {
		const at = id.indexOf("\u0000");
		if (at < 0) return;
		this.SelectTimer(id.slice(0, at), id.slice(at + 1));
	}

	private SelectTimer(thread: string, name: string): void {
		if (!this.Report) return;
		this.TimerId = `${thread}\u0000${name}`;
		let related = TimerRelations(this.Report.Threads, thread, name, this.Timing.From, this.Timing.To);
		if (related.Callers.length === 0 && related.Callees.length === 0) {
			related = TimerRelations(this.Report.Threads, thread, name, 0, this.Report.DurationMs);
		}
		this.Widget<DataGridController>("Callers").SetRows(RelatedRows(related.Callers));
		this.Widget<DataGridController>("Callees").SetRows(RelatedRows(related.Callees));
		this.Widget<WindowController>("CallersWindow").Title = `Callers — ${name}`;
		this.Widget<WindowController>("CalleesWindow").Title = `Callees — ${name}`;
	}

	private RevealTimer(id: string): void {
		if (!this.Report) return;
		const at = id.indexOf("\u0000");
		const thread = id.slice(0, at), name = id.slice(at + 1);
		for (const track of this.Report.Threads) {
			if (track.Thread !== thread) continue;
			const span = track.Spans.find((item) => item.Name === name && item.Start + item.Ms >= this.Timing.From && item.Start <= this.Timing.To)
				?? track.Spans.find((item) => item.Name === name);
			if (span) this.Timing.Reveal(span.Start, Math.max(span.Ms, 1));
		}
	}

	private ShowCpu(): void {
		this.Widget<DataGridController>("Cpu").SetRows(CpuRows({ Cpu: this.CpuNodes() }, this.Symbols));
		if (this.CpuFocus) this.ShowCpuRelations();
		else if (this.TimerId) this.SelectTimerId(this.TimerId);
		else {
			this.Widget<DataGridController>("Callers").SetRows([]);
			this.Widget<DataGridController>("Callees").SetRows([]);
		}
	}

	private FocusCpu(id: string): void {
		const at = id.lastIndexOf(":");
		this.CpuFocus = { Thread: id.slice(0, at), Id: Number(id.slice(at + 1)) };
		this.ShowCpuRelations();
	}

	private ShowCpuRelations(): void {
		const nodes = this.CpuNodes();
		const callers = CpuCallers(nodes, this.CpuFocus!.Thread, this.CpuFocus!.Id);
		const callees = CpuCallees(nodes, this.CpuFocus!.Thread, this.CpuFocus!.Id);
		this.Widget<DataGridController>("Callers").SetRows(CpuRows({ Cpu: callers }, this.Symbols).map((row) => ({
			...row, Cells: { Name: row.Cells["Function"]!.replace(/^(?:│ )+/u, ""), Thread: row.Cells["Thread"]!, Count: row.Cells["Samples"]!, Total: row.Cells["Total"]! },
		})));
		this.Widget<DataGridController>("Callees").SetRows(CpuRows({ Cpu: callees }, this.Symbols).map((row) => ({
			...row, Cells: { Name: row.Cells["Function"]!.replace(/^(?:│ )+/u, ""), Thread: row.Cells["Thread"]!, Count: row.Cells["Samples"]!, Total: row.Cells["Total"]! },
		})));
		const self = nodes.find((node) => node.Thread === this.CpuFocus!.Thread && node.Id === this.CpuFocus!.Id);
		this.Widget<WindowController>("CallersWindow").Title = self ? `Callers — ${self.Name || "(anonymous)"}` : "Callers";
		this.Widget<WindowController>("CalleesWindow").Title = self ? `Callees — ${self.Name || "(anonymous)"}` : "Callees";
	}

	private Drill(): void {
		if (!this.Report) return;
		if (this.CpuFocus) {
			this.CpuSelection = CpuSubtree(this.CpuNodes(), this.CpuFocus.Thread, this.CpuFocus.Id);
			this.ShowCpu();
			this.Status(`CPU: tree under ${this.CpuFocus.Thread}:${this.CpuFocus.Id}`);
			return;
		}
		if (this.TimerId) this.OpenTimer(this.TimerId);
	}

	private ShowStack(): void {
		if (!this.Report || !this.CpuFocus) return;
		const nodes = this.CpuNodes();
		const self = nodes.find((node) => node.Thread === this.CpuFocus!.Thread && node.Id === this.CpuFocus!.Id);
		if (!self) return;
		const stack = [...CpuCallers(nodes, self.Thread, self.Id), self];
		this.Status(stack.map((node) => this.Symbols.Locate(node.Name, node.Url, node.Line, node.Column).Name).join("  >  "));
		this.ShowView(5);
		this.Widget<DataGridController>("Cpu").Reveal(`${self.Thread}:${self.Id}`);
	}

	private Status(text: string): void {
		this.Widget<StatusBarController>("Status").SetText(0, text);
	}

	/** Runs an action; what goes wrong is said in the status bar (a file that is not a trace, one too new). */
	private async Guard(action: () => Promise<void>): Promise<void> {
		try {
			await action();
		}
		catch (error) {
			this.Status(`Could not open: ${(error as Error).message}`);
		}
	}
}
