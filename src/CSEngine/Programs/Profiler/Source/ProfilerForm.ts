// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CpuFrame, type TraceReport } from "@cse/core/Engine/Diagnostics/TraceAnalysis";
import { Form, SetProgramTheme, type ProgramTheme } from "@cse/program";
import type {
	ComboBoxController, DataGridController, FrameTrackController, LabelController, LineChartController, StatusBarController, TimingViewController,
} from "@cse/ui";
import {
	CollectedRows, CpuRows, DropRows, ErrorRows, GcRows, LeakRows, Markers, MemorySeries, OpenTrace, StallRows, SummaryText, TimerRows,
} from "./ProfilerModel";
import { SymbolTable } from "./Symbols";

/** The themes, as the project manager and the table editor offer them; the profiler starts dark, as Insights does. */
export const Themes: { Label: string; Theme: ProgramTheme; }[] = [
	{ Label: "Quasar", Theme: { Kit: "quasar", Theme: "xp-blue" } },
	{ Label: "Quasar (dark)", Theme: { Kit: "quasar", Theme: "xp-blue", Tailwind: { Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" } } },
	{ Label: "Tailwind", Theme: { Kit: "tailwind", Theme: "xp-blue", Tailwind: { Accent: "indigo", Neutral: "zinc", Dark: false, Radius: "md" } } },
	{ Label: "Windows XP", Theme: { Kit: "classic", Theme: "xp-blue" } },
	{ Label: "Windows 7", Theme: { Kit: "classic", Theme: "win7-aero" } },
];

export const DarkTheme = 1;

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

const IsTrace = (path: string): boolean => path.toLowerCase().endsWith(".csetrace");

/**
 * The profiler's window (Content/UI/Profiler.ui.json), as Unreal Insights: the frames on top (the worst 1 % and 0.1 % in
 * color), the threads' timing below with the timers beside it, and a lower panel of frame drops, stalls, garbage
 * collections and memory with its leaks. Clicking a frame, a drop, a stall or a collection shows it in the timing view.
 */
export class ProfilerForm extends Form {
	public Report: TraceReport | null = null;
	public File: string | null = null;
	/** A Test or Prod build's symbols (Symbols...): its errors' stacks read as written. */
	public Symbols = new SymbolTable();
	private CpuSelection: TraceReport["Cpu"] | null = null;

	public override OnConstruct(): void {
		const themes = this.Widget<ComboBoxController<number>>("ThemeBox");
		themes.Options.splice(0, themes.Options.length, ...Themes.map((theme, index) => ({ Value: index, Label: theme.Label })));
		const theme = this.Settings.Get("Profiler.Theme", DarkTheme);
		themes.Choose(theme);
		SetProgramTheme(Themes[theme]?.Theme ?? Themes[DarkTheme]!.Theme);
		const views = this.Widget<ComboBoxController<number>>("ViewBox");
		views.Options.splice(0, views.Options.length, ...Views.map((view, index) => ({ Value: index, Label: view.Label })));
		views.Choose(0);
		this.ShowView(0);

		this.On("ThemeBox", "change", (index) => {
			SetProgramTheme(Themes[index as number]!.Theme);
			this.Settings.Set("Profiler.Theme", index as number);
		});
		this.On("ViewBox", "change", (index) => this.ShowView(index as number));
		this.On("OpenButton", "click", () => void this.Guard(() => this.Pick()));
		this.On("SymbolsButton", "click", () => void this.Guard(() => this.PickSymbols()));
		this.On("CpuAllButton", "click", () => {
			if (!this.Report) return;
			this.CpuSelection = null;
			this.Widget<DataGridController>("Cpu").SetRows(CpuRows(this.Report, this.Symbols));
			this.Status("CPU: sampled over the whole trace");
		});
		this.On("Frames", "select", (index) => {
			const frame = this.Report!.Frames[index as number]!;
			this.Timing.Reveal(frame.Start, frame.Ms);
			const cpu = CpuFrame(this.Report!, frame);
			this.CpuSelection = cpu ?? [];
			this.Widget<DataGridController>("Cpu").SetRows(CpuRows({ ...this.Report!, Cpu: this.CpuSelection }, this.Symbols));
			this.Status(cpu === null ? "Frame CPU unavailable: no confirmed clock or CPU profile"
				: cpu.length === 0 ? `Frame ${frame.Index}: no CPU samples overlap`
					: `Frame ${frame.Index}: sampled CPU over ${frame.Ms.toFixed(3)} ms (coverage may be partial)`);
		});
		this.On("Timing", "select", () => {
			const span = this.Timing.SelectedSpan!;
			this.Status(`${span.Name}: ${span.Ms.toFixed(3)} ms at ${span.Start.toFixed(3)} ms`);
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
		if (this.Report) this.Widget<DataGridController>("Cpu").SetRows(CpuRows({ ...this.Report, Cpu: this.CpuSelection ?? this.Report.Cpu }, this.Symbols));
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
		this.File = file;
		const markers = Markers(report);
		this.Widget<FrameTrackController>("Frames").SetFrames(report.Frames, report.Drops.map((drop) => ({ Index: drop.Frame.Index, Level: drop.Level })));
		this.Timing.SetTracks(report.Threads.map((thread) => ({ Thread: thread.Thread, Rows: Math.max(1, thread.Rows), Spans: thread.Spans })), report.DurationMs, markers);
		const memory = this.Widget<LineChartController>("Memory");
		memory.SetSeries(MemorySeries(report), markers);
		memory.SetView(0, report.DurationMs);
		this.Widget<DataGridController>("Timers").SetRows(TimerRows(report));
		this.Widget<DataGridController>("Drops").SetRows(DropRows(report));
		this.Widget<DataGridController>("Stalls").SetRows(StallRows(report));
		this.Widget<DataGridController>("Gc").SetRows(GcRows(report));
		this.Widget<DataGridController>("Collected").SetRows(CollectedRows(report, this.Symbols));
		this.Widget<DataGridController>("Cpu").SetRows(CpuRows(report, this.Symbols));
		this.Widget<DataGridController>("Leaks").SetRows(LeakRows(report));
		this.Widget<DataGridController>("Errors").SetRows(ErrorRows(report, this.Symbols));
		this.Widget<LabelController>("Summary").Label = SummaryText(report);
		void this.Native.SetTitle(`Profiler - ${file}`);
		this.Status(`${file}: ${report.Drops.length} frame drops, ${report.Gc.length} collections, ${report.Leaks.length} leaks`);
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
