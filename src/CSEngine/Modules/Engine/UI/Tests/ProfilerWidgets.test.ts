// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import WinFrameTrack from "../Source/Components/WinFrameTrack.vue";
import WinLineChart from "../Source/Components/WinLineChart.vue";
import WinTimingView from "../Source/Components/WinTimingView.vue";
import WinWindow from "../Source/Components/WinWindow.vue";
import {
	FrameTrackController, LightProfilerColors, LineChartController, PanelContentScale, PanelRowMetrics, ProfilerColors, ProfilerSurfaceOf, SpanColor, TimingViewController, type TimingTrack,
} from "../Source/Controls/ProfilerControllers";
import { WindowController } from "../Source/Controls/WindowController";
import { UseControl } from "../Source/Core/UseControl";

const Frames = (count: number, slow: number[] = []) => Array.from({ length: count }, (_, i) => ({ Index: i, Start: i * 2, Ms: slow.includes(i) ? 20 : 2 }));

afterEach(() => vi.unstubAllGlobals());

describe("panel chrome metrics", () => {
	it("maps the size slider to a visible scale and preview density to row heights", () => {
		expect(PanelContentScale(0)).toBeCloseTo(0.75);
		expect(PanelContentScale(50)).toBeCloseTo(1.05);
		expect(PanelContentScale(100)).toBeCloseTo(1.35);
		const medium = PanelRowMetrics("medium", 50);
		const small = PanelRowMetrics("small", 50);
		const large = PanelRowMetrics("large", 50);
		expect(small.RowHeight).toBeLessThan(medium.RowHeight);
		expect(large.RowHeight).toBeGreaterThan(medium.RowHeight);
		expect(PanelRowMetrics("medium", 0).RowHeight).toBeLessThan(PanelRowMetrics("medium", 100).RowHeight);
	});
});

describe("profiler surfaces", () => {
	it("keeps Insights' dark panels until a light kit is wearing", () => {
		expect(ProfilerSurfaceOf(true)).toBe(ProfilerColors);
		expect(ProfilerSurfaceOf(false)).toBe(LightProfilerColors);
		expect(LightProfilerColors.Background).not.toBe(ProfilerColors.Background);
		expect(LightProfilerColors.Low01).toBe(ProfilerColors.Low01);
	});
});

describe("FrameTrackController", () => {
	it("draws a bar a frame while they fit, the worst of each pixel when not", () => {
		const c = new FrameTrackController();
		expect(c.Bars(100)).toEqual([]);
		c.SetFrames(Frames(4, [2]), [{ Index: 2, Level: "0.1%" }], 5);
		expect(c.Bars(0)).toEqual([]);
		expect(c.Bars(100).map((bar) => [bar.X, bar.Ms, bar.Drop])).toEqual([[0, 2, ""], [2, 2, ""], [4, 20, "0.1%"], [6, 2, ""]]);
		expect(c.ScaleMs).toBe(40);
		c.SetFrames(Frames(10, [3, 7]), [{ Index: 3, Level: "1%" }, { Index: 7, Level: "0.1%" }, { Index: 6, Level: "1%" }]);
		const bars = c.Bars(5);
		expect(bars).toHaveLength(5);
		expect(bars[1]).toEqual({ X: 1, Width: 1, Ms: 20, Index: 3, Drop: "1%" });
		// a 0.1 % frame wins its pixel over a 1 % one
		expect(bars[3]).toMatchObject({ Ms: 20, Index: 7, Drop: "0.1%" });
		expect(c.ScaleMs).toBe(40);
		c.SetFrames(Frames(2), []);
		expect(c.ScaleMs).toBe(10); // twice the target it kept (5 ms)
		// no frames: twice the target
		expect(new FrameTrackController().ScaleMs).toBe(2 * 1000 / 600);
		expect(new FrameTrackController().Bars(0)).toEqual([]);
	});

	it("measures scale from an empty recording", () => {
		const c = new FrameTrackController();
		c.SetFrames([], []);
		expect(c.ScaleMs).toBeCloseTo(2 * 1000 / 600);
	});

	it("selects a frame and says so; none outside the frames", () => {
		const c = new FrameTrackController();
		const select = vi.fn();
		c.Events.On("select", select);
		c.SetFrames(Frames(3), []);
		c.Select(5);
		c.Select(-1);
		expect(select).not.toHaveBeenCalled();
		c.Select(1);
		expect([c.Selected, select.mock.calls]).toEqual([1, [[1]]]);
	});
});

const Tracks = (): TimingTrack[] => [
	{ Thread: "GameLogic", Rows: 2, Spans: [{ Name: "logic", Start: 0, Ms: 50, Depth: 0 }, { Name: "csharp", Start: 10, Ms: 20, Depth: 1 }, { Name: "logic", Start: 60, Ms: 30, Depth: 0 }] },
	{ Thread: "Render", Rows: 1, Spans: Array.from({ length: 50 }, (_, i) => ({ Name: "render", Start: i * 0.1, Ms: 0.05, Depth: 0 })) },
];

describe("TimingViewController", () => {
	it("draws the spans in view, merging what is narrower than a pixel", () => {
		const c = new TimingViewController();
		const view = vi.fn();
		c.Events.On("view", view);
		c.SetTracks(Tracks(), 100, [{ At: 5, Ms: 0, Color: "red", Label: "GC" }]);
		expect([c.From, c.To]).toEqual([0, 100]);
		expect(view).toHaveBeenLastCalledWith(0, 100);
		const boxes = c.Boxes(100);
		expect(boxes.filter((box) => box.Track === 0).map((box) => [box.Name, box.Row, box.X, box.Width])).toEqual([["logic", 0, 0, 50], ["csharp", 1, 10, 20], ["logic", 0, 60, 30]]);
		// fifty render spans in five pixels: one merged box
		const render = boxes.filter((box) => box.Track === 1);
		expect(render).toHaveLength(1);
		expect(render[0]).toMatchObject({ Merged: 50, Color: ProfilerColors.Merged });
		expect(boxes[0]!.Color).toBe(SpanColor("logic"));
		const metrics = PanelRowMetrics("medium", 50);
		expect(c.Height(metrics)).toBe(2 * metrics.TrackHeader + 3 * metrics.RowHeight);
		expect(c.TrackTop(1, metrics)).toBe(metrics.TrackHeader + 2 * metrics.RowHeight);
		// zoomed in: the render spans apart, the logic spans clipped to the view
		c.SetView(0, 5);
		const close = c.Boxes(1000);
		expect(close.filter((box) => box.Track === 1)).toHaveLength(50);
		expect(close.find((box) => box.Name === "logic")).toMatchObject({ X: 0, Width: 1000 });
		c.SetView(55, 58);
		expect(c.Boxes(300)).toEqual([]);
		// a narrow span after a gap starts a box of its own
		c.SetTracks([{ Thread: "Physics", Rows: 1, Spans: [{ Name: "a", Start: 0, Ms: 0.1, Depth: 0 }, { Name: "b", Start: 50, Ms: 0.1, Depth: 0 }, { Name: "c", Start: 50.1, Ms: 0.1, Depth: 0 }] }], 100);
		expect(c.Boxes(100).map((box) => [box.Name, box.Merged])).toEqual([["a", 1], ["b", 2]]);
		c.SetTracks([], 0);
		expect(c.Duration).toBe(1e-3);
	});

	it("zooms around the cursor, pans, reveals a frame, stays inside the recording", () => {
		const c = new TimingViewController();
		c.SetTracks(Tracks(), 100);
		c.Zoom(0.5, 0.25);
		expect([c.From, c.To]).toEqual([12.5, 62.5]);
		c.Pan(0.5);
		expect([c.From, c.To]).toEqual([37.5, 87.5]);
		c.Pan(1);
		expect([c.From, c.To]).toEqual([50, 100]);
		c.Zoom(10);
		expect([c.From, c.To]).toEqual([0, 100]);
		c.Reveal(40, 10);
		expect([c.From, c.To]).toEqual([35, 55]);
		c.SetView(10, 10);
		expect(c.To - c.From).toBeCloseTo(1e-3);
		c.Zoom(1);
		expect(c.X(c.From, 100)).toBe(0);
	});

	it("ticks the ruler in steps of 1, 2 or 5", () => {
		const c = new TimingViewController();
		c.SetTracks([], 10_000);
		expect(c.Ticks(1000).map((tick) => tick.Label).slice(0, 3)).toEqual(["0.000 s", "1.000 s", "2.000 s"].map((label, i) => (i === 0 ? "0 ms" : label)).map((label) => label.replace(".000 s", " s")));
		c.SetView(0, 1);
		expect(c.Ticks(1000)[1]!.Label).toBe("0.100 ms");
		c.SetView(0, 25);
		expect(c.Ticks(500).map((tick) => tick.Label).slice(0, 2)).toEqual(["0 ms", "5 ms"]);
		expect(c.Ticks(0).length).toBeGreaterThan(0);
		// past a second, in a narrow window: seconds with their milliseconds
		c.SetView(1000, 1010);
		expect(c.Ticks(1000)[0]!.Label).toBe("1.000 s");
	});

	it("selects a span and tells which", () => {
		const c = new TimingViewController();
		const select = vi.fn();
		c.Events.On("select", select);
		c.SetTracks(Tracks(), 100);
		expect(c.SelectedSpan).toBeNull();
		c.Select(5, 0);
		c.Select(0, 9);
		expect(select).not.toHaveBeenCalled();
		c.Select(0, 1);
		expect(c.SelectedSpan!.Name).toBe("csharp");
		expect(select).toHaveBeenCalledWith(0, 1);
	});
});

describe("LineChartController", () => {
	it("draws each series' least and most of every pixel in the window, scaled to its top", () => {
		const c = new LineChartController();
		expect(c.Max).toBe(1);
		c.SetSeries([{ Name: "Heap", Color: "red", Times: [0, 1, 2, 50, 200], Values: [10, 30, 20, 40, 99] }], [{ At: 1, Ms: 0, Color: "blue", Label: "GC" }]);
		c.SetView(0, 100);
		expect(c.Max).toBe(40);
		expect(c.Points(c.Series[0]!, 100, 40)).toBe("0,30.0 1,10.0 2,20.0 50,0.0");
		c.SetSeries([{ Name: "Two", Color: "red", Times: [0, 0.1], Values: [10, 40] }]);
		expect(c.Points(c.Series[0]!, 100, 40)).toBe("0,30.0 0,0.0");
		c.SetView(5, 5);
		expect(c.To).toBeCloseTo(5.001);
	});
});

describe("the profiler's widgets", () => {
	it("the frames track draws its bars and selects on a click", async () => {
		const c = UseControl(new FrameTrackController());
		c.SetFrames(Frames(3, [1]), [{ Index: 1, Level: "1%" }]);
		const wrapper = mount(WinFrameTrack, { props: { controller: c } });
		const bars = wrapper.findAll(".frame-track__bar");
		expect(bars).toHaveLength(3);
		expect(bars[1]!.attributes("fill")).toBe(ProfilerColors.Low1);
		await bars[2]!.trigger("click");
		expect(c.Selected).toBe(2);
		expect(wrapper.findAll(".frame-track__bar")[2]!.attributes("fill")).toBe(ProfilerColors.Selected);
		expect(mount(WinFrameTrack).findAll(".frame-track__bar")).toHaveLength(0);
	});

	it("the timing view zooms on the wheel, pans on a drag, selects a box and says what it is", async () => {
		const observe = vi.fn(), disconnect = vi.fn();
		vi.stubGlobal("ResizeObserver", class { public constructor(private readonly _callback: () => void) { this._callback(); } public observe = observe; public disconnect = disconnect; });
		const c = UseControl(new TimingViewController());
		c.SetTracks(Tracks(), 100, [{ At: 5, Ms: 0, Color: "red", Label: "GC" }]);
		const wrapper = mount(WinTimingView, { props: { controller: c } });
		expect(observe).toHaveBeenCalled();
		expect(wrapper.findAll(".timing-view__box").length).toBeGreaterThan(0);
		expect(wrapper.text()).toContain("GameLogic");
		const root = wrapper.find(".timing-view").element;
		const fire = async (event: Event) => { root.dispatchEvent(event); await nextTick(); };
		const pointer = (type: string, clientX = 0) => new MouseEvent(type, { clientX, bubbles: true, cancelable: true });
		await fire(new WheelEvent("wheel", { deltaY: -1, clientX: 0, bubbles: true, cancelable: true }));
		expect([c.From, c.To]).toEqual([0, 80]);
		await fire(new WheelEvent("wheel", { deltaY: 1, clientX: 4000, bubbles: true, cancelable: true }));
		expect(c.To).toBe(100);
		c.Zoom(0.5);
		await fire(pointer("pointermove", 10));
		await fire(pointer("pointerdown", 100));
		await fire(pointer("pointermove", 20));
		expect(c.From).toBeCloseTo(25 + 50 * 80 / 800);
		await fire(pointer("pointerup"));
		await fire(pointer("pointermove", 0));
		expect(c.From).toBeCloseTo(30);
		await fire(pointer("pointerleave"));
		await wrapper.findAll(".timing-view__box")[0]!.trigger("click");
		await nextTick();
		expect(wrapper.find(".timing-view__info").text()).toMatch(/ms at/);
		wrapper.unmount();
		expect(disconnect).toHaveBeenCalled();
		expect(mount(WinTimingView).find(".timing-view__info").exists()).toBe(false);
	});

	it("the timing view grows with the hosting window's preview and size slider", async () => {
		const observe = vi.fn(), disconnect = vi.fn();
		vi.stubGlobal("ResizeObserver", class { public constructor(private readonly _callback: () => void) { this._callback(); } public observe = observe; public disconnect = disconnect; });
		const window = UseControl(new WindowController({ Title: "Timing" }));
		const timing = UseControl(new TimingViewController());
		timing.SetTracks(Tracks(), 100);
		const wrapper = mount(WinWindow, {
			props: { controller: window },
			slots: { default: () => h(WinTimingView, { controller: timing }) },
		});
		const svgHeight = () => Number(wrapper.find("svg").attributes("height"));
		const base = svgHeight();
		window.SetChrome("small", 50);
		await nextTick();
		expect(svgHeight()).toBeLessThan(base);
		window.SetChrome("large", 100);
		await nextTick();
		expect(svgHeight()).toBeGreaterThan(base);
		wrapper.unmount();
	});

	it("measures its width where the page lays it out", async () => {
		const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(400);
		// a page without ResizeObserver: measured once
		vi.stubGlobal("ResizeObserver", undefined);
		const c = UseControl(new FrameTrackController());
		c.SetFrames(Frames(300), []);
		const wrapper = mount(WinFrameTrack, { props: { controller: c } });
		await nextTick();
		expect(wrapper.find("svg").attributes("width")).toBe("400");
		wrapper.unmount();
		width.mockRestore();
	});

	it("the line chart draws its lines and legend", () => {
		const c = UseControl(new LineChartController());
		c.SetSeries([{ Name: "Memory.JsHeapUsed", Color: "red", Times: [0, 1], Values: [1, 2] }], [{ At: 0.5, Ms: 0, Color: "blue", Label: "GC" }]);
		c.SetView(0, 1);
		const wrapper = mount(WinLineChart, { props: { controller: c } });
		const chartH = PanelRowMetrics("medium", 50).LineChartHeight;
		const midY = (chartH - (1 / 2) * chartH).toFixed(1);
		expect(wrapper.find("polyline").attributes("points")).toBe(`0,${midY} 800,0.0`);
		expect(wrapper.find(".line-chart__item").text()).toBe("Memory.JsHeapUsed");
		expect(wrapper.find("line").attributes("x1")).toBe("400");
		expect(mount(WinLineChart).findAll("polyline")).toHaveLength(0);
	});
});
