// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EncodeTrace, type FCseTraceFile } from "../../../Core/Source/Engine/Diagnostics/CseTrace.ts";
import { ETraceKind, TraceStride, type FThreadTrace } from "../../../Core/Source/Engine/Diagnostics/Trace.ts";
import { Out } from "./global-setup.ts";

const shots = process.env["PROFILER_SHOTS"] ?? join(tmpdir(), "cse-profiler-shots");
let sandbox = "";
let app: ElectronApplication;

/** A thread's trace from [kind, name, start (ms), value] rows, on a clock that starts at 1000. */
function Thread(thread: string, rows: [ETraceKind, string, number, number][]): FThreadTrace {
	const names: string[] = [];
	const events = new Float64Array(rows.length * TraceStride);
	rows.forEach(([kind, name, start, value], i) => {
		if (!names.includes(name)) names.push(name);
		events.set([kind, names.indexOf(name), 1000 + start, value], i * TraceStride);
	});
	return { Thread: thread, Names: names, Events: events, Truncated: false };
}

/** Three seconds of a game at about 500 fps: two hitches (one with a collection in it), a stall, a growing heap, an error. */
function Recording(): FCseTraceFile {
	const render: [ETraceKind, string, number, number][] = [];
	const logic: [ETraceKind, string, number, number][] = [];
	let at = 0;
	for (let frame = 0; frame < 1500; frame++) {
		const ms = frame === 400 ? 32 : frame === 1100 ? 14 : 1.8 + (frame % 7) * 0.05;
		render.push([ETraceKind.Frame, "Frame", at, ms], [ETraceKind.Span, "render", at, ms * 0.6], [ETraceKind.Span, "shadows", at + 0.1, ms * 0.2]);
		logic.push([ETraceKind.Span, "logic", at, ms * 0.4], [ETraceKind.Span, "csharp", at + 0.05, ms * 0.15]);
		if (frame % 50 === 0) logic.push([ETraceKind.Counter, "Memory.JsHeapUsed", at, (20 + frame / 50) * 1024 * 1024]);
		at += ms;
	}
	logic.push([ETraceKind.Wait, "Physics", 1100 * 1.9, 8], [ETraceKind.Error, "[GameLogic] boom\n    at Tick (http://127.0.0.1/assets/1a2b.js:1:200)", 900, 0]);
	return {
		Format: 1, Kind: "csetrace", Title: "Coin Hunt (e2e)", Started: 1000, Ended: 1000 + at,
		Threads: [Thread("GameLogic", logic), Thread("Render", render), Thread("Physics", [[ETraceKind.Span, "physics", 10, 1.2], [ETraceKind.Span, "physics", 30, 1.1]])],
		Bookmarks: [{ At: 1000 + 1500, Name: "boss" }],
		Host: { Gc: [{ Thread: "Render", Start: 1000 + 400 * 1.95 + 2, Ms: 6.5, Kind: "Major", HeapBefore: 60e6, HeapAfter: 31e6 }], Collected: [{ Thread: "Render", Site: "Tick RenderWorker:120", Bytes: 512_000, Count: 900 }], Clock: { TraceUs: 0, EpochMs: 1000 }, Cpu: [{ Thread: "Render", Profile: { startTime: 0, endTime: 3000000, nodes: [{ id: 1, callFrame: { functionName: "Loop", url: "RenderWorker.js", lineNumber: 10, columnNumber: 2 }, children: [2] }, { id: 2, callFrame: { functionName: "Draw", url: "RenderWorker.js", lineNumber: 20, columnNumber: 4 } }], samples: [2, 2], timeDeltas: [0, 3000000] } }] },
	};
}

test.beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "cse-profiler-e2e-"));
	mkdirSync(shots, { recursive: true });
});

test.afterEach(async () => {
	await app?.close();
	rmSync(sandbox, { recursive: true, force: true });
});

const doc = (page: Page) => page.locator('[data-ui="Profiler"]');
const widget = (page: Page, name: string) => doc(page).locator(`[data-name="${name}"]`);

test("managed timers resolve their source after symbols load and remain selectable", async () => {
	const method = "C# Physics.Wasm.PhysicsBridge:Step (double)";
	const recording = Recording();
	recording.Threads.push(Thread("Managed", [[ETraceKind.Span, method, 10, 20]]));
	const fixture = join(sandbox, "Managed.csetrace");
	writeFileSync(fixture, EncodeTrace(recording, false));
	const symbols = join(sandbox, "Symbols");
	mkdirSync(symbols);
	writeFileSync(join(symbols, "PhysicsBridge.dll.map"), JSON.stringify({
		version: 3, file: "PhysicsBridge.dll", sources: ["src/PhysicsBridge.cs"], names: [], mappings: "",
		x_cseManaged: [{ Name: "Physics.Wasm.PhysicsBridge:Step", Parameters: 1, Source: 0, Line: 799, Column: 3 }],
	}));
	app = await electron.launch({ args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), Out, process.env["PROFILER_MANAGED_TRACE"] ?? fixture] });
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(widget(page, "Status")).toContainText("frame drops", { timeout: 30_000 });
	await expect(widget(page, "Timers")).toContainText(method);
	await app.evaluate(({ dialog }, folder) => {
		Object.defineProperty(dialog, "showOpenDialog", { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) });
	}, process.env["PROFILER_MANAGED_SYMBOLS"] ?? symbols);
	await widget(page, "Menu").getByRole("button", { name: "File" }).click();
	await page.getByRole("menuitem", { name: "Load symbols..." }).click();
	await expect(widget(page, "Status")).toContainText("source maps");
	const row = widget(page, "Timers").locator(".win-datagrid__row").filter({ hasText: method });
	await expect(row).toContainText(/PhysicsBridge\.cs:\d+:\d+/u);
	await row.click();
	await expect(widget(page, "Status")).toContainText(/PhysicsBridge\.cs:\d+:\d+/u);
	await page.screenshot({ path: join(shots, "profiler-managed-symbols.png") });
	await row.dblclick();
	await expect(widget(page, "Timing")).toContainText("C#");
	await expect(widget(page, "CallersWindow")).toContainText(method);
});

test("the profiler opens a trace: frames, timing, every panel, the themes - all of it answers", async () => {
	const trace = join(sandbox, "Trace.csetrace");
	writeFileSync(trace, EncodeTrace(Recording(), false));
	app = await electron.launch({ args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), Out, trace] });
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(doc(page)).toBeVisible();
	await expect(widget(page, "Status")).toContainText("15 frame drops", { timeout: 30_000 });
	await expect(widget(page, "Status")).toContainText("Coin Hunt (e2e)");
	// the window's title (the main process sets it), not the page's
	expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())).toContain("Trace.csetrace");
	// the main form appears at once: no layer is still animating in
	await expect(page.locator(".win-ui-layer-enter-active")).toHaveCount(0);
	await page.screenshot({ path: join(shots, "profiler-opened.png") });

	// the frames: a bar per pixel's worst frame, the 0.1 % red, the 1 % orange
	const bars = widget(page, "Frames").locator(".frame-track__bar");
	expect(await bars.count()).toBeGreaterThan(100);
	// 1500 frames: the worst 15 are the 1 %, the worst 2 (the two hitches) the 0.1 %
	await expect(widget(page, "Frames").locator('.frame-track__bar[fill="rgb(233,109,99)"]')).toHaveCount(2);
	await widget(page, "Frames").locator('.frame-track__bar[fill="rgb(233,109,99)"]').first().click();
	await expect(widget(page, "Frames").locator('.frame-track__bar[fill="rgb(255,200,60)"]')).toHaveCount(1);

	// the timing view went to that frame: its spans are wide enough to name; a click says what one is
	const boxes = widget(page, "Timing").locator(".timing-view__box");
	expect(await boxes.count()).toBeGreaterThan(3);
	await expect(widget(page, "Timing")).toContainText("GameLogic");
	await expect(widget(page, "Timing")).toContainText("Render");
	await boxes.first().click();
	await expect(widget(page, "Timing").locator(".timing-view__info")).toContainText("ms at");
	await expect(widget(page, "Status")).toContainText("ms at");
	// the wheel zooms, a drag pans
	const view = widget(page, "Timing").locator(".timing-view");
	const ruler = async () => (await widget(page, "Timing").locator(".timing-view__ruler text").first().textContent()) ?? "";
	const before = await ruler();
	await view.hover();
	await page.mouse.wheel(0, 400);
	await expect.poll(ruler).not.toBe(before);
	const box = (await view.boundingBox())!;
	await page.mouse.move(box.x + 300, box.y + 60);
	await page.mouse.down();
	await page.mouse.move(box.x + 100, box.y + 60, { steps: 5 });
	await page.mouse.up();
	await page.screenshot({ path: join(shots, "profiler-timing.png") });
	// the timers beside it
	await expect(widget(page, "Timers").locator(".win-datagrid__row").first()).toContainText("render");
	await widget(page, "Timers").locator(".win-datagrid__row").filter({ hasText: "logic" }).first().dblclick();
	await expect(widget(page, "Callees")).toContainText("csharp");
	await widget(page, "Callees").locator(".win-datagrid__row").first().dblclick();
	await expect(widget(page, "Callers")).toContainText("logic");
	const timersBar = widget(page, "TimersWindow").locator(".win-window__titlebar");
	const timersBox = (await timersBar.boundingBox())!;
	await page.mouse.move(timersBox.x + 40, timersBox.y + 8);
	await page.mouse.down();
	await page.mouse.move(timersBox.x + 80, timersBox.y + 48, { steps: 4 });
	await page.mouse.up();
	await widget(page, "Menu").getByRole("button", { name: "View" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Insights" }).click();

	// every panel of the lower part, one at a time
	const panels: [string, string, string][] = [
		["Frame drops (1% / 0.1%)", "Drops", "GC Major 6.50 ms on Render"],
		["Thread stalls", "Stalls", "Physics"],
		["Garbage collection", "Gc", "Major"],
		["Memory and leaks", "Leaks", "Memory.JsHeapUsed"],
		["Errors", "Errors", "boom"],
		["CPU call tree", "Cpu", "Draw"],
	];
	for (const [label, grid, text] of panels) {
		await widget(page, "Menu").getByRole("button", { name: "Window" }).click();
		await page.getByRole("menuitem", { name: "Details panel" }).click();
		await page.getByRole("menuitemcheckbox", { name: label }).click();
		await expect(widget(page, grid)).toBeVisible();
		await expect(widget(page, grid)).toContainText(text);
		await page.screenshot({ path: join(shots, `profiler-${grid.toLowerCase()}.png`) });
	}
	await expect(widget(page, "Collected")).toContainText("Tick RenderWorker:120");
	await widget(page, "Menu").getByRole("button", { name: "Window" }).click();
	await page.getByRole("menuitem", { name: "CPU: whole trace" }).click();
	await expect(widget(page, "Status")).toContainText("CPU: sampled over the whole trace");
	await expect(widget(page, "Cpu")).toContainText("Draw");
	await expect(widget(page, "Cpu")).toContainText("RenderWorker.js");
	await widget(page, "Cpu").locator(".win-datagrid__row").filter({ hasText: "Draw" }).click();
	await widget(page, "Menu").getByRole("button", { name: "Window" }).click();
	await page.getByRole("menuitem", { name: "Call stack" }).click();
	await expect(widget(page, "Status")).toContainText("Loop");
	await expect(widget(page, "Status")).toContainText("Draw");
	await page.screenshot({ path: join(shots, "profiler-cpu-whole-trace.png") });
	await expect(widget(page, "Memory").locator("polyline")).toHaveCount(1);
	// a drop's row shows its frame
	await widget(page, "Menu").getByRole("button", { name: "Window" }).click();
	await page.getByRole("menuitem", { name: "Details panel" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Frame drops" }).click();
	await widget(page, "Drops").locator(".win-datagrid__row").nth(1).dblclick();
	await expect(widget(page, "Frames").locator('.frame-track__bar[fill="rgb(255,200,60)"]')).toHaveCount(1);

	// the themes, as the project manager's
	for (const theme of ["Windows XP (Blue)", "Tailwind (light)", "Bootstrap (dark)", "Babylon (dark)", "Craft (dark)"]) {
		await widget(page, "Menu").getByRole("button", { name: "Theme" }).click();
		await page.getByRole("menuitemcheckbox", { name: theme }).click();
		await expect(widget(page, "Menu").locator(".win-menu__levels")).toHaveCount(0);
		await page.screenshot({ path: join(shots, `profiler-theme-${theme.replace(/\W+/gu, "-").toLowerCase()}.png`) });
	}
	await expect(page.locator(".win-root")).toHaveClass(/win-kit--craft/);

	// An optional real engine recording exercises a full-sized sampled tree.
	const realTrace = process.env["PROFILER_REAL_TRACE"];
	if (realTrace) {
		await app.close();
		app = await electron.launch({ args: [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), Out, realTrace] });
		const realPage = await app.firstWindow();
		await realPage.setViewportSize({ width: 1280, height: 800 });
		await expect(widget(realPage, "Status")).toContainText("frames", { timeout: 30_000 });
		await widget(realPage, "Menu").getByRole("button", { name: "Window" }).click();
		await realPage.getByRole("menuitem", { name: "Details panel" }).click();
		await realPage.getByRole("menuitemcheckbox", { name: "CPU call tree" }).click();
		await expect(widget(realPage, "Cpu")).toContainText("(root)");
		await realPage.screenshot({ path: join(shots, "profiler-cpu-real.png") });
		await widget(realPage, "Frames").locator(".frame-track__bar").nth(100).click();
		await expect(widget(realPage, "Status")).toContainText("Frame");
		await realPage.screenshot({ path: join(shots, "profiler-cpu-selected-frame.png") });
		const realSymbols = process.env["PROFILER_REAL_SYMBOLS"];
		if (realSymbols) {
			await app.evaluate(({ dialog }, folder) => {
				Object.defineProperty(dialog, "showOpenDialog", { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) });
			}, realSymbols);
			await widget(realPage, "Menu").getByRole("button", { name: "File" }).click();
			await realPage.getByRole("menuitem", { name: "Load symbols..." }).click();
			await expect(widget(realPage, "Status")).toContainText("source maps", { timeout: 30_000 });
			await widget(realPage, "Cpu").locator(".win-datagrid").evaluate((element, scroll) => {
				element.scrollTop = scroll;
				element.dispatchEvent(new Event("scroll"));
			}, Number(process.env["PROFILER_SYMBOL_SCROLL"] ?? "200"));
			await expect(widget(realPage, "Cpu")).toContainText(process.env["PROFILER_SYMBOL_EXPECT"] ?? "DiagnosticsAgent.ts", { timeout: 30_000 });
			await realPage.screenshot({ path: join(shots, "profiler-cpu-symbols-real.png") });
		}
	}
});
