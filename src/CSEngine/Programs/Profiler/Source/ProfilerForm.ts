// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CpuCallees, CpuCallers, CpuFrame, CpuSubtree, TimerRelations, TimersInRange, type CpuTreeNode, type TraceReport,
} from "@cse/core/Engine/Diagnostics/TraceAnalysis";
import { Form, SetProgramTheme, type ProgramTheme } from "@cse/program";
import {
	DefaultToolThemeIndex, ToolThemeIndex, ToolThemes, WindowState, type ComboBoxController, type DataGridController,
	type FrameTrackController, type LabelController, type LineChartController, type StatusBarController,
	type TimingViewController, type WindowController,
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

	public override OnConstruct(): void {
		const themes = this.Widget<ComboBoxController<number>>("ThemeBox");
		themes.Options.splice(0, themes.Options.length, ...Themes.map((theme, index) => ({ Value: index, Label: theme.Label })));
		const theme = ToolThemeIndex(this.Settings.Get("Profiler.Theme", Themes[DarkTheme]!.Label), DarkTheme);
		themes.Choose(theme);
		SetProgramTheme(Themes[theme]!.Theme);
		const views = this.Widget<ComboBoxController<number>>("ViewBox");
		views.Options.splice(0, views.Options.length, ...Views.map((view, index) => ({ Value: index, Label: view.Label })));
		views.Choose(0);
		this.ShowView(0);
		this.PlaceWindows();

		this.On("ThemeBox", "change", (index) => {
			SetProgramTheme(Themes[index as number]!.Theme);
			this.Settings.Set("Profiler.Theme", Themes[index as number]!.Label);
		});
		this.On("ViewBox", "change", (index) => this.ShowView(index as number));
		this.On("OpenButton", "click", () => void this.Guard(() => this.Pick()));
		this.On("SymbolsButton", "click", () => void this.Guard(() => this.PickSymbols()));
		this.On("ResetLayoutButton", "click", () => this.PlaceWindows());
		this.On("CpuAllButton", "click", () => {
			if (!this.Report) return;
			this.CpuSelection = null;
			this.CpuFocus = null;
			this.ShowCpu();
			this.Status("CPU: sampled over the whole trace");
		});
		this.On("DrillButton", "click", () => this.Drill());
		this.On("StackButton", "click", () => this.ShowStack());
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

	/** Puts every Insights panel back where the document placed it. */
	public PlaceWindows(): void {
		for (const name of Panels) {
			const item = this.Document.Find(name)!;
			const window = item.Controller as WindowController;
			if (window.State === WindowState.Minimized) window.Restore();
			if (window.State === WindowState.Maximized) window.Restore();
			window.SetVisible(true);
			window.MoveTo(item.Node.X, item.Node.Y);
			window.SetSize(item.Node.Width, item.Node.Height);
		}
	}

	/** The lower panel shows one view's widgets and hides the others'. */
	public ShowView(index: number): void {
		Views.forEach((view, i) => {
			for (const widget of view.Widgets) this.Widget<{ SetVisible(visible: boolean): void; }>(widget).SetVisible(i === index);
		});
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
		this.Widget<ComboBoxController<number>>("ViewBox").Choose(5);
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
