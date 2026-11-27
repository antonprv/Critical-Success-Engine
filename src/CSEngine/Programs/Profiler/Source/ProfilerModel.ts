// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DecodeTrace } from "@cse/core/Engine/Diagnostics/CseTrace";
import { Analyze, type FRelatedTimer, type FTraceReport } from "@cse/core/Engine/Diagnostics/TraceAnalysis";
import { ProfilerColors, type FChartSeries, type FDataGridRow, type FTimingMarker } from "@cse/ui";
import { CSSymbolTable } from "./Symbols";

/** Reads a .csetrace (either form) into the report the profiler shows. */
export function OpenTrace(bytes: Uint8Array): FTraceReport {
	return Analyze(DecodeTrace(bytes));
}

const Ms = (value: number): string => value.toFixed(3);

/** Bytes as MB (the memory views). */
export const Megabytes = (bytes: number): string => (bytes / 1024 / 1024).toFixed(2);

/** The Timers panel: each span of each thread, the most time first. */
export function TimerRows(report: Pick<FTraceReport, "Timers">, symbols?: CSSymbolTable): FDataGridRow[] {
	return report.Timers.map((timer) => ({
		Id: `${timer.Thread}\u0000${timer.Name}`,
		Cells: { Name: symbols?.DescribeManaged(timer.Name) ?? timer.Name, Thread: timer.Thread, Count: `${timer.Count}`, Total: Ms(timer.TotalMs), Average: Ms(timer.AverageMs), Min: Ms(timer.MinMs), Max: Ms(timer.MaxMs) },
	}));
}

/** Callers or callees of a timer or a sampled node. */
export function RelatedRows(rows: readonly FRelatedTimer[]): FDataGridRow[] {
	return rows.map((row) => ({
		Id: `${row.Thread}\u0000${row.Name}`,
		Cells: { Name: row.Name, Thread: row.Thread, Count: `${row.Count}`, Total: Ms(row.TotalMs) },
	}));
}

/** Every frame of the worst 1 % (the 0.1 % marked as errors), with what took its time; the id is the frame's index. */
export function DropRows(report: FTraceReport): FDataGridRow[] {
	return report.Drops.map((drop) => ({
		Id: `${drop.Frame.Index}`,
		Cells: { Frame: `${drop.Frame.Index}`, At: Ms(drop.Frame.Start), Ms: Ms(drop.Frame.Ms), Level: drop.Level, Causes: drop.Causes.join("; ") || "-" },
		...drop.Level === "0.1%" ? { Error: true } : { Warning: true },
	}));
}

/** Every time a thread stood still; the id is its place in the report's list. */
export function StallRows(report: FTraceReport): FDataGridRow[] {
	return report.Stalls.map((stall, i) => ({ Id: `${i}`, Cells: { Thread: stall.Thread, At: Ms(stall.Start), Ms: Ms(stall.Ms), Reason: stall.Reason } }));
}

/** Every collection, with what it freed. */
export function GcRows(report: FTraceReport): FDataGridRow[] {
	return report.Gc.map((gc, i) => ({
		Id: `${i}`,
		Cells: { Thread: gc.Thread, At: Ms(gc.Start), Ms: Ms(gc.Ms), Kind: gc.Kind, Before: Megabytes(gc.HeapBefore), After: Megabytes(gc.HeapAfter), Freed: Megabytes(gc.HeapBefore - gc.HeapAfter) },
		...gc.Ms > 1000 / 144 ? { Warning: true } : {},
	}));
}

/** Where the collected memory was allocated, most first. */
export function CollectedRows(report: FTraceReport, symbols: CSSymbolTable = new CSSymbolTable()): FDataGridRow[] {
	return report.Collected.map((site, i) => ({ Id: `${i}`, Cells: { Thread: site.Thread, Site: symbols.ResolveSite(site.Site), KB: (site.Bytes / 1024).toFixed(1), Samples: `${site.Count}` } }));
}

/** Sampled CPU call paths; times are estimates over the whole recording. */
export function CpuRows(report: Pick<FTraceReport, "Cpu">, symbols: CSSymbolTable = new CSSymbolTable()): FDataGridRow[] {
	return report.Cpu.map((node) => {
		const place = symbols.Locate(node.Name, node.Url, node.Line, node.Column);
		return {
			Id: `${node.Thread}:${node.Id}`,
			Cells: {
				Thread: node.Thread,
				Function: `${"│ ".repeat(node.Depth)}${place.Name}`,
				File: place.File,
				Line: place.Line,
				Self: Ms(node.SelfMs),
				Total: Ms(node.TotalMs),
				Samples: `${node.Samples}`,
			},
		};
	});
}

/** Every error, where it happened read through the build's symbols (none: as recorded). */
export function ErrorRows(report: FTraceReport, symbols: CSSymbolTable = new CSSymbolTable()): FDataGridRow[] {
	return report.Errors.map((error, i) => ({
		Id: `${i}`,
		Cells: { Thread: error.Thread, At: Ms(error.At), Message: error.Message, Where: error.Stack.map((frame) => symbols.Resolve(frame)).join("  <  ") || "-" },
		Error: true,
	}));
}

/** What only grew. */
export function LeakRows(report: FTraceReport): FDataGridRow[] {
	return report.Leaks.map((leak, i) => {
		const bytes = leak.Name.startsWith("Memory.");
		const show = (value: number) => (bytes ? `${Megabytes(value)} MB` : `${Math.round(value)}`);
		return { Id: `${i}`, Cells: { Thread: leak.Thread, Name: leak.Name, From: show(leak.From), To: show(leak.To), PerSecond: bytes ? `${(leak.PerSecond / 1024).toFixed(1)} KB/s` : leak.PerSecond.toFixed(2) }, Error: true };
	});
}

const Palette = ["rgb(90,140,210)", "rgb(127,202,159)", "rgb(244,186,112)", "rgb(233,109,99)", "rgb(204,153,204)", "rgb(100,200,255)", "rgb(220,220,120)"];

/** The memory chart's lines: every thread's byte gauges. */
export function MemorySeries(report: FTraceReport): FChartSeries[] {
	return report.Counters.filter((series) => series.Name.startsWith("Memory."))
		.map((series, i) => ({ Name: `${series.Thread} ${series.Name}`, Color: Palette[i % Palette.length]!, Times: series.Times, Values: series.Values }));
}

/** The marks across the timing view and the charts: collections, bookmarks, the 0.1 % frames. */
export function Markers(report: FTraceReport): FTimingMarker[] {
	return [
		...report.Gc.map((gc) => ({ At: gc.Start, Ms: gc.Ms, Color: ProfilerColors.Gc, Label: `GC ${gc.Kind} ${gc.Ms.toFixed(2)} ms (${gc.Thread})` })),
		...report.Bookmarks.map((mark) => ({ At: mark.At, Ms: 0, Color: ProfilerColors.Bookmark, Label: mark.Name })),
		...report.Drops.filter((drop) => drop.Level === "0.1%").map((drop) => ({ At: drop.Frame.Start, Ms: drop.Frame.Ms, Color: ProfilerColors.Low01, Label: `Frame ${drop.Frame.Index}: ${drop.Frame.Ms.toFixed(2)} ms` })),
	];
}

/** The line under the frames: what the recording says in a few numbers. */
export function SummaryText(report: FTraceReport): string {
	const s = report.Summary;
	const parts = [
		`${report.Title}`,
		`${(report.DurationMs / 1000).toFixed(1)} s`,
		`${s.Frames} frames`,
		`avg ${s.AverageFps.toFixed(1)} fps (${s.AverageMs.toFixed(2)} ms)`,
		`1% low ${s.Low1Fps.toFixed(1)}`,
		`0.1% low ${s.Low01Fps.toFixed(1)}`,
		`longest ${s.LongestMs.toFixed(2)} ms`,
		`${report.Gc.length} GC`,
		`${report.Stalls.length} stalls`,
		`${report.Leaks.length} leaks`,
		`${report.Errors.length} errors`,
	];
	if (report.Truncated.length > 0) parts.push(`truncated: ${report.Truncated.join(", ")}`);
	return parts.join("  |  ");
}
