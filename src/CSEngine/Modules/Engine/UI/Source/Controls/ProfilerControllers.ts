// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlEvents } from "../Core/ControlBase";

/** Accents that stay the same in every theme (Insights' frame and marker colours). */
const Accents = {
	Frame: "rgb(90,140,210)",
	Selected: "rgb(255,200,60)",
	Low1: "rgb(244,186,112)",
	Low01: "rgb(233,109,99)",
	Target: "rgb(127,202,159)",
	Gc: "rgb(204,153,204)",
	Bookmark: "rgb(100,200,255)",
} as const;

/** Unreal Insights' dark panels. */
export const ProfilerColors = {
	Background: "rgb(26,26,26)",
	Panel: "rgb(36,36,36)",
	Grid: "rgb(60,60,60)",
	Text: "rgb(200,200,200)",
	Faded: "rgb(120,120,120)",
	Merged: "rgb(90,90,90)",
	...Accents,
} as const;

/** The same charts on a light kit: readable text on the theme's surface. */
export const LightProfilerColors = {
	Background: "rgb(245,245,245)",
	Panel: "rgb(232,232,232)",
	Grid: "rgb(200,200,200)",
	Text: "rgb(32,32,32)",
	Faded: "rgb(96,96,96)",
	Merged: "rgb(168,168,168)",
	...Accents,
} as const;

export type FProfilerSurface = { [K in keyof typeof ProfilerColors]: string };

/** Dark charts until a light kit is wearing (Classic, Tailwind light, Quasar light). */
export const ProfilerSurfaceOf = (dark: boolean): FProfilerSurface => (dark ? ProfilerColors : LightProfilerColors);

/** A span name's color, the same each time (Insights colors timers by their name). */
export function SpanColor(name: string): string {
	let hash = 0;
	for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
	return `hsl(${((hash % 360) + 360) % 360}, 55%, 52%)`;
}

/** Where a sorted list of starts first reaches `value` (binary search). */
function LowerBound<T>(items: readonly T[], value: number, at: (item: T) => number): number {
	let low = 0, high = items.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (at(items[middle]!) < value) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** A frame the track draws (ms from the recording's start). */
export interface FTrackFrame { Index: number; Start: number; Ms: number; }

export type FDropLevel = "" | "1%" | "0.1%";

/** One bar of the frames track: a frame, or the longest of the frames under one column of pixels. */
export interface FFrameBar { X: number; Width: number; Ms: number; Index: number; Drop: FDropLevel; }

export type FFrameTrackEvents = FControlEvents & { select: [index: number]; };

/** Unreal Insights' Frames panel: a bar per frame (its length is its height), the worst 1 % and 0.1 % in color. */
export class CSFrameTrackController extends CSControlBase<FFrameTrackEvents> {
	public Frames: FTrackFrame[] = [];
	public Drops = new Map<number, FDropLevel>();
	public Selected = -1;
	/** The frame time the target line is drawn at. */
	public TargetMs = 1000 / 600;
	private scaleMs = this.TargetMs * 2;

	public SetFrames(frames: readonly FTrackFrame[], drops: readonly { Index: number; Level: Exclude<FDropLevel, "">; }[], targetMs = this.TargetMs): void {
		this.Frames = [...frames];
		this.Drops = new Map(drops.map((drop) => [drop.Index, drop.Level]));
		this.TargetMs = targetMs;
		this.Selected = -1;
		this.scaleMs = this.MeasureScaleInternal();
	}

	/** The bars for a track this many pixels wide: 2 px a frame while they fit, else the longest frame of each pixel. */
	public Bars(width: number): FFrameBar[] {
		const count = this.Frames.length;
		if (count === 0 || width <= 0) return [];
		if (count * 2 <= width) return this.Frames.map((frame, i) => ({ X: i * 2, Width: 2, Ms: frame.Ms, Index: frame.Index, Drop: this.Drops.get(frame.Index) ?? "" }));
		const bars: FFrameBar[] = [];
		const columns = Math.floor(width);
		for (let column = 0; column < columns; column++) {
			const from = Math.floor((column * count) / columns), to = Math.max(from + 1, Math.floor(((column + 1) * count) / columns));
			let worst = this.Frames[from]!;
			let drop: FDropLevel = "";
			for (let i = from; i < to && i < count; i++) {
				const frame = this.Frames[i]!;
				if (frame.Ms > worst.Ms) worst = frame;
				const level = this.Drops.get(frame.Index) ?? "";
				if (level === "0.1%" || (level === "1%" && drop === "")) drop = level;
			}
			bars.push({ X: column, Width: 1, Ms: worst.Ms, Index: worst.Index, Drop: drop });
		}
		return bars;
	}

	/**
	 * The time at the top of the track: twice the 99th percentile frame, at least twice the target - the ordinary
	 * frames show, the hitches reach the top.
	 */
	public get ScaleMs(): number { return this.scaleMs; }

	private MeasureScaleInternal(): number {
		if (this.Frames.length === 0) return this.TargetMs * 2;
		const sorted = this.Frames.map((frame) => frame.Ms).sort((a, b) => a - b);
		return Math.max(this.TargetMs * 2, 2 * sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!);
	}

	public Select(index: number): void {
		if (index < 0 || index >= this.Frames.length) return;
		this.Selected = index;
		this.Events.Emit("select", index);
	}
}

/** A span on a thread's track. */
export interface FTimingSpan { Name: string; Start: number; Ms: number; Depth: number; }

/** A thread's track. */
export interface FTimingTrack { Thread: string; Rows: number; Spans: FTimingSpan[]; }

/** A mark across the tracks: a collection, a bookmark, a dropped frame. */
export interface FTimingMarker { At: number; Ms: number; Color: string; Label: string; }

/** A box the timing view draws: a span, or spans too narrow to tell apart merged into one. */
export interface FTimingBox { Track: number; Row: number; X: number; Width: number; Name: string; Color: string; Span: number; Merged: number; }

export type FTimingViewEvents = FControlEvents & { select: [track: number, span: number]; view: [from: number, to: number]; };

/** Rows of a track: its header, then a row for each depth. */
export const TrackHeader = 18, RowHeight = 16;

/** Layout numbers derived from a window's preview density and size slider. */
export interface FPanelMetrics {
	/** Preview density alone (small / medium / large). */
	Density: number;
	/** Size slider alone (about 0.75×..1.35× at 0..100). */
	Scale: number;
	TrackHeader: number;
	RowHeight: number;
	Ruler: number;
	Label: number;
	SpanLabel: number;
	FrameTrackHeight: number;
	LineChartHeight: number;
}

const PanelDensityOf = (preview: string): number => (preview === "small" ? 0.75 : preview === "large" ? 1.3 : 1);

/** Maps the panel menu's size slider (0..100) to a visible content scale (~0.75×..1.35×). */
export function PanelContentScale(size: number): number {
	const t = Math.min(100, Math.max(0, size)) / 100;
	return 0.75 + t * 0.6;
}

/** Row heights, ruler and chart sizes for a window preview and size slider. */
export function PanelRowMetrics(preview: string, size: number): FPanelMetrics {
	const density = PanelDensityOf(preview);
	const scale = PanelContentScale(size);
	const factor = density * scale;
	return {
		Density: density,
		Scale: scale,
		TrackHeader: Math.max(12, Math.round(TrackHeader * factor)),
		RowHeight: Math.max(10, Math.round(RowHeight * factor)),
		Ruler: Math.max(14, Math.round(20 * factor)),
		Label: Math.max(8, Math.round(11 * factor)),
		SpanLabel: Math.max(7, Math.round(10 * factor)),
		FrameTrackHeight: Math.max(48, Math.round(80 * factor)),
		LineChartHeight: Math.max(96, Math.round(160 * factor)),
	};
}

/**
 * Unreal Insights' Timing view: a track per thread with its spans nested by depth, over a window of time that zooms
 * (around the cursor) and pans; spans narrower than a pixel merge, so a long recording draws as fast as a short one.
 */
export class CSTimingViewController extends CSControlBase<FTimingViewEvents> {
	public Tracks: FTimingTrack[] = [];
	public Markers: FTimingMarker[] = [];
	public Duration = 1;
	public From = 0;
	public To = 1;
	public Selected: { Track: number; Span: number; } | null = null;
	private _longest: number[] = [];

	public SetTracks(tracks: readonly FTimingTrack[], duration: number, markers: readonly FTimingMarker[] = []): void {
		this.Tracks = [...tracks];
		this.Markers = [...markers];
		this._longest = tracks.map((track) => track.Spans.reduce((longest, span) => Math.max(longest, span.Ms), 0));
		this.Duration = Math.max(duration, 1e-3);
		this.Selected = null;
		this.SetView(0, this.Duration);
	}

	/** Shows from..to (ms), kept inside the recording and at least a microsecond wide. */
	public SetView(from: number, to: number): void {
		const width = Math.min(this.Duration, Math.max(1e-3, to - from));
		const start = Math.min(Math.max(0, from), this.Duration - width);
		this.From = start;
		this.To = start + width;
		this.Events.Emit("view", this.From, this.To);
	}

	/** The wheel: closer (factor < 1) or farther, keeping the time under the cursor (at 0..1 across) where it is. */
	public Zoom(factor: number, at = 0.5): void {
		const span = this.To - this.From, pivot = this.From + span * at, width = span * factor;
		this.SetView(pivot - width * at, pivot - width * at + width);
	}

	/** A drag: the window moves by this part of its width. */
	public Pan(fraction: number): void {
		const span = this.To - this.From;
		this.SetView(this.From + span * fraction, this.To + span * fraction);
	}

	/** Shows a stretch of time (a frame) with a margin of half its length around it. */
	public Reveal(start: number, ms: number): void {
		this.SetView(start - ms / 2, start + ms * 1.5);
	}

	public X(time: number, width: number): number {
		return ((time - this.From) / (this.To - this.From)) * width;
	}

	public TrackTop(track: number, metrics: FPanelMetrics = PanelRowMetrics("medium", 50)): number {
		let top = 0;
		for (let i = 0; i < track; i++) top += metrics.TrackHeader + this.Tracks[i]!.Rows * metrics.RowHeight;
		return top;
	}

	public Height(metrics: FPanelMetrics = PanelRowMetrics("medium", 50)): number {
		return this.TrackTop(this.Tracks.length, metrics);
	}

	/** What to draw for a view this many pixels wide. */
	public Boxes(width: number): FTimingBox[] {
		const boxes: FTimingBox[] = [];
		this.Tracks.forEach((track, t) => {
			const first = LowerBound(track.Spans, this.From - this._longest[t]!, (span) => span.Start);
			// the last narrow box of each row, while spans keep merging into it
			const merging = new Map<number, FTimingBox>();
			for (let i = first; i < track.Spans.length; i++) {
				const span = track.Spans[i]!;
				if (span.Start > this.To) break;
				if (span.Start + span.Ms < this.From) continue;
				const x = Math.max(0, this.X(span.Start, width)), right = Math.min(width, this.X(span.Start + span.Ms, width));
				const w = right - x;
				if (w >= 1) {
					merging.delete(span.Depth);
					boxes.push({ Track: t, Row: span.Depth, X: x, Width: w, Name: span.Name, Color: SpanColor(span.Name), Span: i, Merged: 1 });
					continue;
				}
				const open = merging.get(span.Depth);
				if (open && x - (open.X + open.Width) < 1) {
					open.Width = Math.max(open.Width, right - open.X);
					open.Merged++;
					open.Color = ProfilerColors.Merged;
					continue;
				}
				const box: FTimingBox = { Track: t, Row: span.Depth, X: x, Width: Math.max(w, 1), Name: span.Name, Color: SpanColor(span.Name), Span: i, Merged: 1 };
				merging.set(span.Depth, box);
				boxes.push(box);
			}
		});
		return boxes;
	}

	/** The time ruler: a tick every 1, 2 or 5 of a power of ten, about every 100 px. */
	public Ticks(width: number): { X: number; Label: string; }[] {
		const span = this.To - this.From, rough = (span * 100) / Math.max(width, 1);
		const power = 10 ** Math.floor(Math.log10(rough));
		const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
		const ticks: { X: number; Label: string; }[] = [];
		for (let time = Math.ceil(this.From / step) * step; time <= this.To; time += step) {
			ticks.push({ X: this.X(time, width), Label: time >= 1000 ? `${(time / 1000).toFixed(step >= 1000 ? 0 : 3)} s` : `${time.toFixed(step >= 1 ? 0 : 3)} ms` });
		}
		return ticks;
	}

	public Select(track: number, span: number): void {
		if (!this.Tracks[track]?.Spans[span]) return;
		this.Selected = { Track: track, Span: span };
		this.Events.Emit("select", track, span);
	}

	public get SelectedSpan(): FTimingSpan | null {
		return this.Selected ? this.Tracks[this.Selected.Track]!.Spans[this.Selected.Span]! : null;
	}
}

/** A line of a chart: a counter over time. */
export interface FChartSeries { Name: string; Color: string; Times: number[]; Values: number[]; }

/** Unreal Insights' counter graphs (and Memory Insights'): lines over the same window of time as the timing view. */
export class CSLineChartController extends CSControlBase {
	public Series: FChartSeries[] = [];
	public Markers: FTimingMarker[] = [];
	public From = 0;
	public To = 1;

	public SetSeries(series: readonly FChartSeries[], markers: readonly FTimingMarker[] = []): void {
		this.Series = [...series];
		this.Markers = [...markers];
	}

	public SetView(from: number, to: number): void {
		this.From = from;
		this.To = Math.max(to, from + 1e-3);
	}

	/** The largest value in the window (at least 1): the chart's top. */
	public get Max(): number {
		let max = 1;
		for (const series of this.Series) {
			series.Times.forEach((time, i) => {
				if (time >= this.From && time <= this.To) max = Math.max(max, series.Values[i]!);
			});
		}
		return max;
	}

	/** A series' polyline for a chart of this size: the least and the most of each pixel column. */
	public Points(series: FChartSeries, width: number, height: number): string {
		const max = this.Max, columns = new Map<number, [number, number]>();
		series.Times.forEach((time, i) => {
			if (time < this.From || time > this.To) return;
			const x = Math.round(((time - this.From) / (this.To - this.From)) * width), value = series.Values[i]!;
			const column = columns.get(x);
			columns.set(x, column ? [Math.min(column[0], value), Math.max(column[1], value)] : [value, value]);
		});
		const y = (value: number) => (height - (value / max) * height).toFixed(1);
		return [...columns].sort((a, b) => a[0] - b[0]).flatMap(([x, [low, high]]) => (low === high ? [`${x},${y(low)}`] : [`${x},${y(low)}`, `${x},${y(high)}`])).join(" ");
	}
}

/** @deprecated Use FFrameTrackEvents. */
export type { FFrameTrackEvents as FrameTrackEvents };

/** @deprecated Use FTimingViewEvents. */
export type { FTimingViewEvents as TimingViewEvents };

/** @deprecated Use FChartSeries. */
export type { FChartSeries as ChartSeries };

/** @deprecated Use FDropLevel. */
export type { FDropLevel as DropLevel };

/** @deprecated Use FFrameBar. */
export type { FFrameBar as FrameBar };

/** @deprecated Use FPanelMetrics. */
export type { FPanelMetrics as PanelMetrics };

/** @deprecated Use FProfilerSurface. */
export type { FProfilerSurface as ProfilerSurface };

/** @deprecated Use FTimingBox. */
export type { FTimingBox as TimingBox };

/** @deprecated Use FTimingMarker. */
export type { FTimingMarker as TimingMarker };

/** @deprecated Use FTimingSpan. */
export type { FTimingSpan as TimingSpan };

/** @deprecated Use FTimingTrack. */
export type { FTimingTrack as TimingTrack };

/** @deprecated Use FTrackFrame. */
export type { FTrackFrame as TrackFrame };

export { CSFrameTrackController as FrameTrackController };

export { CSTimingViewController as TimingViewController };

export { CSLineChartController as LineChartController };
