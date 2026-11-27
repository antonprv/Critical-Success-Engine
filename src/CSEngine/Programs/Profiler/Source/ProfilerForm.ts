// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CpuCallees, CpuCallers, CpuFrame, CpuSubtree, TimerRelations, TimersInRange, type FCpuTreeNode, type FTraceReport,
} from "@cse/core/Engine/Diagnostics/TraceAnalysis";
import { CSProgramForm, SetProgramTheme, type FProgramTheme } from "@cse/program";
import {
	DefaultToolThemeIndex, ToolThemeIndex, ToolThemes, type CSDataGridController,
	type CSFrameTrackController, type CSLabelController, type CSLineChartController, type CSMenuController, type FMenuItem,
	type CSStatusBarController, type CSTimingViewController, type CSWindowController, type LayoutNode,
} from "@cse/ui";
import {
	CollectedRows, CpuRows, DropRows, ErrorRows, GcRows, LeakRows, Markers, MemorySeries, OpenTrace, RelatedRows, StallRows, SummaryText, TimerRows,
} from "./ProfilerModel";
import { CSSymbolTable } from "./Symbols";

export const Themes: { Label: string; Theme: FProgramTheme; }[] = ToolThemes.map((theme) => ({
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

/** Which panels a preset hides. The document's splits give that space to the panels that stay. */
const Layouts: Record<string, readonly string[]> = {
	insights: [],
	timing: ["DetailsWindow"],
	cpu: ["TimersWindow"],
	memory: ["CallersWindow", "CalleesWindow"],
};

const LayoutChoices = [
	{ Id: "insights", Label: "Insights" },
	{ Id: "timing", Label: "Timing" },
	{ Id: "cpu", Label: "CPU" },
	{ Id: "memory", Label: "Memory" },
	{ Id: "float", Label: "Floating" },
];

const IsTrace = (path: string): boolean => path.toLowerCase().endsWith(".csetrace");

/**
 * The profiler's window, as Unreal Insights: frames, a timing view whose window
 * of time filters the timers, callers and callees of the selected timer or
 * sampled node, and panels the user can drag.
 */
export class CSProfilerForm extends CSProgramForm {
	public Report: FTraceReport | null = null;
	public File: string | null = null;
	/** A Test or Prod build's symbols (Symbols...): its errors' stacks read as written. */
	public Symbols = new CSSymbolTable();
	private CpuSelection: FTraceReport["Cpu"] | null = null;
	private CpuFocus: { Thread: string; Id: number; } | null = null;
	private TimerId: string | null = null;

	private get Menu(): CSMenuController { return this.Widget<CSMenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Profiler.Theme", Themes[DarkTheme]!.Label), DarkTheme);
		SetProgramTheme(Themes[theme]!.Theme);
		this.BuildMenuInternal(theme);
		this.Widget<{ SetVisible(visible: boolean): void; }>("OpenHotkey").SetVisible(false);
		this.On("OpenHotkey", "click", () => void this.GuardInternal(() => this.Pick()));
		this.Widget<CSLabelController>("Summary").SetVisible(false);
		this.ShowView(0);
		this.ChooseLayout("insights");
		for (const name of Panels) {
			this.On(name, "close", () => this.SyncWindowChecksInternal());
			this.On(name, "visible-change", () => this.SyncWindowChecksInternal());
		}
		for (const [name, index] of [["TabDrops", 0], ["TabStalls", 1], ["TabGc", 2], ["TabMemory", 3], ["TabErrors", 4], ["TabCpu", 5]] as const) {
			this.On(name, "click", () => this.ShowView(index));
		}

		this.On("Menu", "invoke", (item) => this.OnMenuInternal(item as FMenuItem));
		this.On("Frames", "select", (index) => {
			const frame = this.Report!.Frames[index as number]!;
			this.Timing.Reveal(frame.Start, frame.Ms);
			if (!this.Widget<{ Visible: boolean; }>("Cpu").Visible) {
				this.CpuSelection = null;
				this.StatusInternal(`Frame ${frame.Index}: ${frame.Ms.toFixed(3)} ms`);
				return;
			}
			const cpu = CpuFrame(this.Report!, frame);
			this.CpuSelection = cpu ?? [];
			this.CpuFocus = null;
			this.ShowCpuInternal();
			this.StatusInternal(cpu === null ? "Frame CPU unavailable: no confirmed clock or CPU profile"
				: cpu.length === 0 ? `Frame ${frame.Index}: no CPU samples overlap`
					: `Frame ${frame.Index}: sampled CPU over ${frame.Ms.toFixed(3)} ms (coverage may be partial)`);
		});
		this.On("Timing", "select", () => {
			const span = this.Timing.SelectedSpan!;
			this.StatusInternal(`${span.Name}: ${span.Ms.toFixed(3)} ms at ${span.Start.toFixed(3)} ms`);
			this.SelectTimerInternal(this.Timing.Tracks[this.Timing.Selected!.Track]!.Thread, span.Name);
		});
		this.On("Timing", "view", () => {
			if (!this.Report) return;
			this.Widget<CSLineChartController>("Memory").SetView(this.Timing.From, this.Timing.To);
			this.RefreshTimersInternal();
		});
		this.On("Timers", "selection-change", (ids) => {
			const id = (ids as string[])[0];
			if (id) this.SelectTimerIdInternal(id);
		});
		this.On("Timers", "activate", (id) => this.OpenTimerInternal(id as string));
		this.On("Callers", "activate", (id) => this.OpenTimerInternal(id as string));
		this.On("Callees", "activate", (id) => this.OpenTimerInternal(id as string));
		this.On("Cpu", "selection-change", (ids) => {
			const id = (ids as string[])[0];
			if (id) this.FocusCpuInternal(id);
		});
		this.On("Cpu", "activate", (id) => {
			this.FocusCpuInternal(id as string);
			this.DrillInternal();
		});
		this.On("Drops", "activate", (id) => this.Widget<CSFrameTrackController>("Frames").Select(this.Report!.Frames.findIndex((frame) => `${frame.Index}` === id)));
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

		void this.GuardInternal(async () => {
			const start = (await this.Native.StartFiles()).find(IsTrace);
			if (start !== undefined) await this.OpenFile(start);
		});
		this.Native.OnOpenFiles((files) => {
			const trace = files.find(IsTrace);
			if (trace !== undefined) void this.GuardInternal(() => this.OpenFile(trace));
		});
	}

	private get Timing(): CSTimingViewController { return this.Widget<CSTimingViewController>("Timing"); }

	/** The lower panel shows one view's widgets and hides the others'. */
	public ShowView(index: number): void {
		Views.forEach((view, i) => {
			for (const widget of view.Widgets) this.Widget<{ SetVisible(visible: boolean): void; }>(widget).SetVisible(i === index);
		});
		for (const item of this.Menu.Find("panel")!.Items!) item.Checked = item.Id === `view-${index}`;
	}

	/** File, Window, Layout and Theme, in place of the old toolbar. */
	private BuildMenuInternal(theme: number): void {
		const windows: FMenuItem[] = Panels.map((name) => ({
			Id: `win-${name}`, Label: this.Widget<CSWindowController>(name).Title, Checkable: true, Checked: true,
		}));
		this.Menu.Items.splice(0, this.Menu.Items.length,
			{ Id: "file", Label: "&File", Items: [
				{ Id: "open", Label: "&Open trace...", Shortcut: "Ctrl+O" },
				{ Id: "symbols", Label: "&Load symbols..." },
			] },
			{ Id: "window", Label: "&Window", Items: [
				...windows,
				{ Id: "sep-window", Label: "", Separator: true },
				{ Id: "cpu-all", Label: "CPU: whole trace" },
				{ Id: "drill", Label: "Callers / drill" },
				{ Id: "stack", Label: "Call stack" },
				{ Id: "sep-views", Label: "", Separator: true },
				{ Id: "panel", Label: "Details panel", Items: Views.map((view, index) => ({ Id: `view-${index}`, Label: view.Label, Checkable: true, Checked: index === 0 })) },
			] },
			{ Id: "layout", Label: "&View", Items: LayoutChoices.map((choice) => ({ Id: `layout-${choice.Id}`, Label: choice.Label, Checkable: true, Checked: choice.Id === "insights" })) },
			{ Id: "theme", Label: "&Theme", Items: Themes.map((entry, index) => ({ Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === theme })) },
		);
	}

	private OnMenuInternal(item: FMenuItem): void {
		if (item.Id === "open") { void this.GuardInternal(() => this.Pick()); return; }
		if (item.Id === "symbols") { void this.GuardInternal(() => this.PickSymbols()); return; }
		if (item.Id === "cpu-all") { this.ShowWholeCpuInternal(); return; }
		if (item.Id === "drill") { this.DrillInternal(); return; }
		if (item.Id === "stack") { this.ShowStackInternal(); return; }
		if (item.Id.startsWith("layout-")) { this.ChooseLayout(item.Id.slice("layout-".length)); return; }
		if (item.Id.startsWith("theme-")) { this.ChooseThemeInternal(Number(item.Id.slice("theme-".length))); return; }
		if (item.Id.startsWith("view-")) { this.ShowView(Number(item.Id.slice("view-".length))); return; }
		if (item.Id.startsWith("win-")) { this.TogglePanelInternal(item); return; }
	}

	private ShowWholeCpuInternal(): void {
		if (!this.Report) return;
		this.CpuSelection = null;
		this.CpuFocus = null;
		this.ShowCpuInternal();
		this.StatusInternal("CPU: sampled over the whole trace");
	}

	private ChooseThemeInternal(index: number): void {
		SetProgramTheme(Themes[index]!.Theme);
		this.Settings.Set("Profiler.Theme", Themes[index]!.Label);
		for (const item of this.Menu.Find("theme")!.Items!) item.Checked = item.Id === `theme-${index}`;
		this.StatusInternal(Themes[index]!.Label);
	}

	/** Shows the preset's panels in that preset's arrangement, not as holes in one fixed tree. */
	public ChooseLayout(id: string): void {
		if (!Layouts[id] && id !== "float") return;
		this.ArrangeInternal(id);
		const hidden = new Set(id === "float" ? [] : Layouts[id]!);
		for (const name of Panels) {
			const window = this.Widget<CSWindowController>(name);
			if (hidden.has(name)) window.SetVisible(false);
			else if (window.Closed) window.Reopen();
			else window.SetVisible(true);
		}
		for (const item of this.Menu.Find("layout")!.Items!) item.Checked = item.Id === `layout-${id}`;
		if (id === "cpu") this.ShowView(5);
		if (id === "memory") this.ShowView(3);
		this.Document.Reindex();
		this.SyncWindowChecksInternal();
	}

	/** Each preset is its own tree. Floating puts every panel on the desktop, with the tabs along the bottom. */
	private ArrangeInternal(id: string): void {
		const node = (name: string): LayoutNode => this.Document.Find(name)!.Node;
		const place = (name: string, axis: "horizontal" | "vertical", weights: number[], children: LayoutNode[]): void => {
			const item = node(name);
			item.Type = "split";
			item.Props["Axis"] = axis;
			item.Props["Weights"] = weights;
			item.Children = children;
		};
		const frames = node("FramesWindow");
		const timing = node("TimingWindow");
		const timers = node("TimersWindow");
		const callers = node("CallersWindow");
		const callees = node("CalleesWindow");
		const details = node("DetailsWindow");
		const workspace = node("Workspace");
		if (id === "float") {
			workspace.Type = "desktop";
			workspace.Children = [frames, timing, timers, callers, callees, details];
			return;
		}
		workspace.Type = "split";
		if (id === "timing") {
			place("Columns", "horizontal", [0.7, 0.3], [timing, timers]);
			place("Workspace", "vertical", [0.16, 0.84], [frames, node("Columns")]);
			return;
		}
		if (id === "cpu") {
			place("Calls", "horizontal", [1, 1], [callers, callees]);
			place("Side", "vertical", [0.62, 0.38], [details, node("Calls")]);
			place("Columns", "horizontal", [0.55, 0.45], [timing, node("Side")]);
			place("Workspace", "vertical", [0.14, 0.86], [frames, node("Columns")]);
			return;
		}
		if (id === "memory") {
			place("Columns", "horizontal", [0.42, 0.58], [timers, details]);
			place("Workspace", "vertical", [0.14, 0.86], [frames, node("Columns")]);
			return;
		}
		place("Calls", "horizontal", [1, 1], [callers, callees]);
		place("Side", "vertical", [0.5, 0.5], [timers, node("Calls")]);
		place("Columns", "horizontal", [0.58, 0.42], [timing, node("Side")]);
		place("Body", "vertical", [0.72, 0.28], [node("Columns"), details]);
		place("Workspace", "vertical", [0.14, 0.86], [frames, node("Body")]);
	}

	private InTreeInternal(name: string): boolean {
		let found = false;
		const walk = (node: LayoutNode): void => {
			if (node.Name === name) found = true;
			for (const child of node.Children ?? []) walk(child);
		};
		walk(this.Document.Layout.Root);
		return found;
	}

	private TogglePanelInternal(item: FMenuItem): void {
		const name = item.Id.slice("win-".length);
		const window = this.Widget<CSWindowController>(name);
		if (item.Checked) {
			if (window.Closed) window.Reopen();
			else window.SetVisible(true);
			if (!this.InTreeInternal(name)) {
				const workspace = this.Document.Find("Workspace")!.Node;
				workspace.Children = [...(workspace.Children ?? []), this.Document.Find(name)!.Node];
				this.Document.Reindex();
			}
		} else window.SetVisible(false);
		this.SyncWindowChecksInternal();
	}

	private SyncWindowChecksInternal(): void {
		for (const item of this.Menu.Find("window")!.Items!) {
			if (!item.Id.startsWith("win-")) continue;
			const name = item.Id.slice("win-".length);
			const window = this.Widget<CSWindowController>(name);
			item.Checked = window.Visible && !window.Closed && this.InTreeInternal(name);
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
		this.Symbols = new CSSymbolTable(maps);
		if (this.Report) this.Widget<CSDataGridController>("Errors").SetRows(ErrorRows(this.Report, this.Symbols));
		if (this.Report) this.Widget<CSDataGridController>("Collected").SetRows(CollectedRows(this.Report, this.Symbols));
		if (this.Report) this.ShowCpuInternal();
		if (this.Report) this.RefreshTimersInternal();
		this.StatusInternal(`${this.Symbols.Count} source maps from ${folder}`);
	}

	public async OpenFile(file: string): Promise<void> {
		this.StatusInternal(`Opening ${file}...`);
		this.ShowReport(OpenTrace(await this.Native.ReadBytes(file)), file);
	}

	/** Fills every view from a report. */
	public ShowReport(report: FTraceReport, file: string): void {
		this.Report = report;
		this.CpuSelection = null;
		this.CpuFocus = null;
		this.TimerId = null;
		this.File = file;
		const markers = Markers(report);
		this.Widget<CSFrameTrackController>("Frames").SetFrames(report.Frames, report.Drops.map((drop) => ({ Index: drop.Frame.Index, Level: drop.Level })));
		this.Timing.SetTracks(report.Threads.map((thread) => ({ Thread: thread.Thread, Rows: Math.max(1, thread.Rows), Spans: thread.Spans })), report.DurationMs, markers);
		const memory = this.Widget<CSLineChartController>("Memory");
		memory.SetSeries(MemorySeries(report), markers);
		memory.SetView(0, report.DurationMs);
		this.RefreshTimersInternal();
		this.Widget<CSDataGridController>("Drops").SetRows(DropRows(report));
		this.Widget<CSDataGridController>("Stalls").SetRows(StallRows(report));
		this.Widget<CSDataGridController>("Gc").SetRows(GcRows(report));
		this.Widget<CSDataGridController>("Collected").SetRows(CollectedRows(report, this.Symbols));
		this.ShowCpuInternal();
		this.Widget<CSDataGridController>("Leaks").SetRows(LeakRows(report));
		this.Widget<CSDataGridController>("Errors").SetRows(ErrorRows(report, this.Symbols));
		const summary = SummaryText(report);
		this.Widget<CSLabelController>("Summary").Label = summary;
		this.Widget<CSStatusBarController>("Status").SetText(1, summary);
		void this.Native.SetTitle(`Profiler - ${file}`);
		this.StatusInternal(`${file}: ${report.Drops.length} frame drops, ${report.Gc.length} collections, ${report.Leaks.length} leaks`);
	}

	private CpuNodesInternal(): FCpuTreeNode[] {
		return this.CpuSelection ?? this.Report!.Cpu;
	}

	private RefreshTimersInternal(): void {
		this.Widget<CSDataGridController>("Timers").SetRows(TimerRows({ Timers: TimersInRange(this.Report!.Threads, this.Timing.From, this.Timing.To) }, this.Symbols));
	}

	private OpenTimerInternal(id: string): void {
		this.RevealTimerInternal(id);
		this.SelectTimerIdInternal(id);
	}

	private SelectTimerIdInternal(id: string): void {
		const at = id.indexOf("\u0000");
		if (at < 0) return;
		this.SelectTimerInternal(id.slice(0, at), id.slice(at + 1));
	}

	private SelectTimerInternal(thread: string, name: string): void {
		if (!this.Report) return;
		this.TimerId = `${thread}\u0000${name}`;
		if (name.startsWith("C# ")) this.StatusInternal(this.Symbols.DescribeManaged(name));
		let related = TimerRelations(this.Report.Threads, thread, name, this.Timing.From, this.Timing.To);
		if (related.Callers.length === 0 && related.Callees.length === 0) {
			related = TimerRelations(this.Report.Threads, thread, name, 0, this.Report.DurationMs);
		}
		this.Widget<CSDataGridController>("Callers").SetRows(RelatedRows(related.Callers));
		this.Widget<CSDataGridController>("Callees").SetRows(RelatedRows(related.Callees));
		this.Widget<CSWindowController>("CallersWindow").Title = `Callers — ${name}`;
		this.Widget<CSWindowController>("CalleesWindow").Title = `Callees — ${name}`;
	}

	private RevealTimerInternal(id: string): void {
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

	private ShowCpuInternal(): void {
		this.Widget<CSDataGridController>("Cpu").SetRows(CpuRows({ Cpu: this.CpuNodesInternal() }, this.Symbols));
		if (this.CpuFocus) this.ShowCpuRelationsInternal();
		else if (this.TimerId) this.SelectTimerIdInternal(this.TimerId);
		else {
			this.Widget<CSDataGridController>("Callers").SetRows([]);
			this.Widget<CSDataGridController>("Callees").SetRows([]);
		}
	}

	private FocusCpuInternal(id: string): void {
		const at = id.lastIndexOf(":");
		this.CpuFocus = { Thread: id.slice(0, at), Id: Number(id.slice(at + 1)) };
		this.ShowCpuRelationsInternal();
	}

	private ShowCpuRelationsInternal(): void {
		const nodes = this.CpuNodesInternal();
		const callers = CpuCallers(nodes, this.CpuFocus!.Thread, this.CpuFocus!.Id);
		const callees = CpuCallees(nodes, this.CpuFocus!.Thread, this.CpuFocus!.Id);
		this.Widget<CSDataGridController>("Callers").SetRows(CpuRows({ Cpu: callers }, this.Symbols).map((row) => ({
			...row, Cells: { Name: row.Cells["Function"]!.replace(/^(?:│ )+/u, ""), Thread: row.Cells["Thread"]!, Count: row.Cells["Samples"]!, Total: row.Cells["Total"]! },
		})));
		this.Widget<CSDataGridController>("Callees").SetRows(CpuRows({ Cpu: callees }, this.Symbols).map((row) => ({
			...row, Cells: { Name: row.Cells["Function"]!.replace(/^(?:│ )+/u, ""), Thread: row.Cells["Thread"]!, Count: row.Cells["Samples"]!, Total: row.Cells["Total"]! },
		})));
		const self = nodes.find((node) => node.Thread === this.CpuFocus!.Thread && node.Id === this.CpuFocus!.Id);
		this.Widget<CSWindowController>("CallersWindow").Title = self ? `Callers — ${self.Name || "(anonymous)"}` : "Callers";
		this.Widget<CSWindowController>("CalleesWindow").Title = self ? `Callees — ${self.Name || "(anonymous)"}` : "Callees";
	}

	private DrillInternal(): void {
		if (!this.Report) return;
		if (this.CpuFocus) {
			this.CpuSelection = CpuSubtree(this.CpuNodesInternal(), this.CpuFocus.Thread, this.CpuFocus.Id);
			this.ShowCpuInternal();
			this.StatusInternal(`CPU: tree under ${this.CpuFocus.Thread}:${this.CpuFocus.Id}`);
			return;
		}
		if (this.TimerId) this.OpenTimerInternal(this.TimerId);
	}

	private ShowStackInternal(): void {
		if (!this.Report || !this.CpuFocus) return;
		const nodes = this.CpuNodesInternal();
		const self = nodes.find((node) => node.Thread === this.CpuFocus!.Thread && node.Id === this.CpuFocus!.Id);
		if (!self) return;
		const stack = [...CpuCallers(nodes, self.Thread, self.Id), self];
		this.StatusInternal(stack.map((node) => this.Symbols.Locate(node.Name, node.Url, node.Line, node.Column).Name).join("  >  "));
		this.ShowView(5);
		this.Widget<CSDataGridController>("Cpu").Reveal(`${self.Thread}:${self.Id}`);
	}

	private StatusInternal(text: string): void {
		this.Widget<CSStatusBarController>("Status").SetText(0, text);
	}

	/** Runs an action; what goes wrong is said in the status bar (a file that is not a trace, one too new). */
	private async GuardInternal(action: () => Promise<void>): Promise<void> {
		try {
			await action();
		}
		catch (error) {
			this.StatusInternal(`Could not open: ${(error as Error).message}`);
		}
	}
}

/** @deprecated Use CSProfilerForm. */
export { CSProfilerForm as ProfilerForm };
