// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import WinDevConsole from "../Source/Components/WinDevConsole.vue";
import WinStatOverlay from "../Source/Components/WinStatOverlay.vue";
import { DevConsoleController, MaxCompletionLines, type DevConsoleCompletion, type DevConsoleMode } from "../Source/Controls/DevConsoleController";
import { StatOverlayController, type FStatPanel } from "../Source/Controls/StatOverlayController";
import { CSUiManager } from "../Source/Documents/UiManager";
import { EngineConsoleId, EngineScreens, EngineStatsId, StatsEveryMs, WithEngineDocuments, type EngineConsole } from "../Source/Runtime/EngineScreens";
import { UseControl } from "../Source/Core/UseControl";

const Commands: DevConsoleCompletion[] = [
	{ Command: "stat fps", Help: "Display average FPS.", Kind: "command" },
	{ Command: "stat unit", Help: "Frame times.", Kind: "command" },
	{ Command: "t.MaxFPS", Help: "Cap.", Kind: "variable" },
];

function Controller() {
	const c = new DevConsoleController();
	const history: DevConsoleCompletion[] = [{ Command: "stat gpu", Help: "", Kind: "history" }, { Command: "help", Help: "", Kind: "history" }];
	c.SetCompleter((input) => (input === "" ? history : Commands.filter((command) => command.Command.toLowerCase().includes(input.toLowerCase()))));
	return c;
}

describe("DevConsoleController: Unreal's console keys", () => {
	it("completes what is typed, the faded rest of the pick shown", () => {
		const c = Controller();
		c.Input("stat");
		expect(c.Completions.map((x) => x.Command)).toEqual(["stat fps", "stat unit"]);
		expect(c.Cursor).toBe(0);
		expect(c.Precompleted).toBe(" fps");
		c.Input("fps");
		expect(c.Precompleted).toBe(""); // the pick doesn't start with it
		c.Input("");
		expect(c.Completions).toEqual([]);
		expect(c.Precompleted).toBe("");
	});

	it("Tab completes, a Tab again walks the list; Shift+Tab walks back", () => {
		const c = Controller();
		c.Input("stat");
		expect(c.KeyDown("Tab")).toBe(true);
		expect(c.Value).toBe("stat fps");
		c.KeyDown("Tab");
		expect(c.Value).toBe("stat unit");
		c.KeyDown("Tab", { Shift: true });
		expect(c.Value).toBe("stat fps");
		c.Input("stat");
		c.KeyDown("Tab", { Shift: true });
		expect(c.Value).toBe("stat unit"); // round to the far end
		c.Input("zzz");
		expect(c.KeyDown("Tab")).toBe(true);
		expect(c.Value).toBe("zzz");
	});

	it("arrows walk the list, round at the ends; with nothing matching, the history", () => {
		const c = Controller();
		c.Input("stat");
		c.KeyDown("ArrowUp");
		expect(c.Value).toBe("stat unit");
		c.KeyDown("ArrowUp");
		expect(c.Value).toBe("stat fps");
		c.KeyDown("ArrowDown");
		expect(c.Value).toBe("stat unit");
		const empty = Controller();
		empty.KeyDown("ArrowUp");
		expect(empty.Value).toBe("stat gpu");
		empty.KeyDown("ArrowUp");
		expect(empty.Value).toBe("help");
		const none = new DevConsoleController();
		expect(none.KeyDown("ArrowDown")).toBe(true);
		expect(none.Value).toBe("");
	});

	it("Enter runs the line, Escape clears it or closes; other keys are the field's", () => {
		const c = Controller();
		const submit = vi.fn(), close = vi.fn();
		c.Events.On("submit", submit);
		c.Events.On("close", close);
		c.Input("stat fps");
		c.KeyDown("Enter");
		expect(submit).toHaveBeenCalledWith("stat fps");
		expect(c.Value).toBe("");
		c.KeyDown("NumpadEnter");
		expect(submit).toHaveBeenLastCalledWith("");
		c.Input("x");
		c.KeyDown("Escape");
		expect(c.Value).toBe("");
		expect(close).not.toHaveBeenCalled();
		c.KeyDown("Escape");
		expect(close).toHaveBeenCalled();
		expect(c.KeyDown("KeyA")).toBe(false);
	});

	it("scrolls the log back and forth, five lines with Ctrl, never past its ends", () => {
		const c = Controller();
		c.SetLines(Array.from({ length: 10 }, (_, i) => ({ Text: `${i}`, Color: "white" })));
		c.KeyDown("PageUp");
		expect(c.Scroll).toBe(1);
		c.KeyDown("PageUp", { Ctrl: true });
		expect(c.Scroll).toBe(6);
		c.Wheel(-1);
		c.KeyDown("PageUp", { Ctrl: true });
		expect(c.Scroll).toBe(9);
		c.KeyDown("PageDown", { Ctrl: true });
		expect(c.Scroll).toBe(4);
		c.Wheel(1);
		c.KeyDown("PageDown", { Ctrl: true });
		expect(c.Scroll).toBe(0);
		c.KeyDown("PageUp");
		c.KeyDown("PageUp");
		c.SetLines([{ Text: "one", Color: "white" }]);
		expect(c.Scroll).toBe(0);
	});

	it("shows at most twenty completions, says how many more; a click picks one", () => {
		const c = new DevConsoleController();
		c.SetCompleter(() => Array.from({ length: MaxCompletionLines + 3 }, (_, i) => ({ Command: `c${i}`, Help: "", Kind: "command" as const })));
		c.Input("c");
		expect(c.Shown.Items).toHaveLength(MaxCompletionLines);
		expect(c.Shown.More).toBe(3);
		c.Choose(4);
		expect([c.Cursor, c.Value]).toEqual([4, "c4"]);
		c.Choose(99);
		expect(c.Value).toBe("c4");
	});

	it("forgets what was typed when it closes", () => {
		const c = Controller();
		c.SetMode("typing");
		c.Input("stat");
		c.SetMode("open");
		expect(c.Value).toBe("stat");
		c.SetMode("closed");
		expect([c.Value, c.Completions.length]).toEqual(["", 0]);
	});
});

describe("WinDevConsole", () => {
	it("draws nothing closed; the input line typing; the log over three quarters open", async () => {
		const c = UseControl(Controller());
		const wrapper = mount(WinDevConsole, { props: { controller: c }, attachTo: document.body });
		expect(wrapper.find(".dev-console").exists()).toBe(false);
		c.SetMode("typing");
		await nextTick();
		await nextTick();
		expect(wrapper.find(".dev-console--typing").exists()).toBe(true);
		expect(wrapper.find(".dev-console__log").exists()).toBe(false);
		expect(document.activeElement).toBe(wrapper.find("input").element);
		c.SetMode("open");
		c.SetLines([{ Text: "Cmd: stat fps", Color: "rgb(180,180,180)" }, { Text: "", Color: "red" }]);
		await nextTick();
		const lines = wrapper.findAll(".dev-console__line");
		expect(lines.map((line) => line.element.textContent)).toEqual(["Cmd: stat fps", " "]);
		expect(lines[0]!.attributes("style")).toContain("color: rgb(180, 180, 180)");
		await wrapper.find(".dev-console__log").trigger("wheel", { deltaY: -1 });
		expect(c.Scroll).toBe(1);
		await nextTick();
		expect(wrapper.findAll(".dev-console__line")).toHaveLength(1);
		wrapper.unmount();
	});

	it("types into the controller, keeps keys from the game, lists completions in their colors", async () => {
		const c = UseControl(Controller());
		c.SetMode("typing");
		const wrapper = mount(WinDevConsole, { props: { controller: c }, attachTo: document.body });
		const outside = vi.fn();
		window.addEventListener("keydown", outside);
		const input = wrapper.find("input");
		(input.element as HTMLInputElement).value = "stat";
		await input.trigger("input");
		expect(c.Value).toBe("stat");
		const items = wrapper.findAll(".dev-console__completion");
		expect(items.map((item) => item.find(".dev-console__command").text())).toEqual(["stat fps", "stat unit"]);
		expect(items[0]!.classes()).toContain("dev-console__completion--picked");
		expect(items[0]!.find(".dev-console__command").attributes("style")).toContain("color: rgb(255, 255, 255)");
		expect(items[1]!.find(".dev-console__command").attributes("style")).toContain("color: rgb(144, 109, 185)");
		expect(wrapper.find(".dev-console__ghost").text()).toBe("stat fps");
		const tab = new KeyboardEvent("keydown", { code: "Tab", bubbles: true, cancelable: true });
		input.element.dispatchEvent(tab);
		expect(tab.defaultPrevented).toBe(true);
		expect(c.Value).toBe("stat fps");
		const letter = new KeyboardEvent("keydown", { code: "KeyA", bubbles: true, cancelable: true });
		input.element.dispatchEvent(letter);
		expect(letter.defaultPrevented).toBe(false);
		expect(outside).not.toHaveBeenCalled();
		await wrapper.findAll(".dev-console__completion")[1]!.trigger("mousedown");
		expect(c.Value).toBe("stat unit");
		const up = vi.fn();
		window.addEventListener("keyup", up);
		input.element.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW", bubbles: true }));
		expect(up).not.toHaveBeenCalled();
		window.removeEventListener("keyup", up);
		window.removeEventListener("keydown", outside);
		wrapper.unmount();
	});

	it("says how many more matches there are, and stands alone without a controller", async () => {
		const c = UseControl(new DevConsoleController());
		c.SetCompleter(() => Array.from({ length: 25 }, (_, i) => ({ Command: `c${i}`, Help: i === 0 ? "first" : "", Kind: "history" as const })));
		c.SetMode("typing");
		c.Input("c");
		const wrapper = mount(WinDevConsole, { props: { controller: c } });
		expect(wrapper.find(".dev-console__more").text()).toBe("[5 more matches]");
		expect(wrapper.find(".dev-console__help").text()).toBe("first");
		expect(mount(WinDevConsole).find(".dev-console").exists()).toBe(false);
	});
});

const Panels = (): FStatPanel[] => [
	{ Name: "fps", Rows: [{ Title: "", TitleColor: "white", Cells: [{ Text: "600.00 FPS", Color: "green" }] }] },
	{
		Name: "unit",
		Rows: [{ Title: "Frame", TitleColor: "rgb(100,255,100)", Cells: [{ Text: "1.67 ms", Color: "green" }] }],
		Graph: [{ Name: "Frame", Color: "rgb(100,255,100)", Values: [1, 200] }],
	},
];

describe("WinStatOverlay", () => {
	it("draws the panels' rows, titles to the left of their values, and stat unitgraph", async () => {
		const c = UseControl(new StatOverlayController());
		expect(c.Graph).toBeNull();
		c.SetPanels(Panels(), 2);
		expect(c.TargetMs).toBe(2);
		const wrapper = mount(WinStatOverlay, { props: { controller: c } });
		const rows = wrapper.findAll(".stat-overlay__row");
		expect(rows.map((row) => row.text())).toEqual(["600.00 FPS", "Frame:   " + "1.67 ms"]);
		expect(wrapper.find(".stat-overlay__title").attributes("style")).toContain("color: rgb(100, 255, 100)");
		const line = wrapper.find("polyline");
		// frames far over the target: the axis reaches the longest (and a tenth), the target line near the bottom
		expect(line.attributes("points")).toBe("0,119.5 2,10.9");
		expect(Number(wrapper.find("line").attributes("y1"))).toBeCloseTo(120 - 2 * 120 / 220);
		// frames within it: the target at 85 % of the height
		c.SetPanels([{ ...Panels()[1]!, Graph: [{ Name: "Frame", Color: "red", Values: [1] }] }], 2);
		await nextTick();
		expect(Number(wrapper.find("line").attributes("y1"))).toBeCloseTo(120 - 120 * 0.85);
		c.SetPanels([Panels()[0]!]);
		expect(c.TargetMs).toBe(2);
		expect(mount(WinStatOverlay).find("svg").exists()).toBe(false);
	});
});

describe("EngineScreens: the developer console", () => {
	function Console() {
		const listeners = new Set<() => void>();
		const console = {
			Mode: "closed" as DevConsoleMode,
			Lines: [{ Text: "hello", Color: "white" }],
			Shown: new Set<string>(),
			Manager: { Variable: (name: string) => (name === "t.TargetFrameTimeThreshold" ? { Value: "3" } : undefined) },
			Submit: vi.fn(),
			Close: vi.fn(),
			Complete: vi.fn(() => Commands),
			Panels: vi.fn(() => Panels()),
			OnChange: (listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			Change: () => listeners.forEach((listener) => listener()),
		};
		return console;
	}

	const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0)); await nextTick(); };

	function Make() {
		const state = { loading: { visible: false, label: "", fraction: 0 }, menu: { visible: false, mode: 0, scenes: [], currentSceneId: null }, hud: { visible: false, lines: [], bars: [] } };
		let give: ((console: EngineConsole) => void) | null = null;
		const page = {
			State: state, Title: "Game", Resume: vi.fn(), SelectScene: vi.fn(), IsStartMenu: () => true,
			UseDocumentScreens: vi.fn(), Pause: vi.fn(), SetTouchMode: vi.fn(),
			OnConsole: (listener: (console: EngineConsole) => void) => { give = listener; },
		};
		const manager = new CSUiManager(WithEngineDocuments({ Manifest: { FileVersion: 1, Documents: [] }, Load: async () => "" }));
		const screens = new EngineScreens(manager, page);
		return { manager, screens, Give: (console: EngineConsole) => give!(console) };
	}

	it("shows the console's document while it is up, runs and closes through it", async () => {
		const { manager, screens, Give } = Make();
		const console = Console();
		Give(console);
		await settle();
		expect(manager.IsShown(EngineConsoleId)).toBe(false);
		console.Mode = "typing";
		console.Change();
		await settle();
		const screen = manager.Get(EngineConsoleId)!;
		const controller = screen.Controller<DevConsoleController>("Console");
		expect(controller.Mode).toBe("typing");
		expect(controller.Lines).toEqual([{ Text: "hello", Color: "white" }]);
		controller.Input("stat");
		expect(console.Complete).toHaveBeenCalledWith("stat");
		controller.Input("stat fps");
		controller.KeyDown("Enter");
		expect(console.Submit).toHaveBeenCalledWith("stat fps");
		controller.KeyDown("Escape");
		expect(console.Close).toHaveBeenCalled();
		console.Mode = "open";
		console.Change();
		await settle();
		expect(controller.Mode).toBe("open");
		console.Mode = "closed";
		console.Change();
		await settle();
		expect(manager.IsShown(EngineConsoleId)).toBe(false);
		// opened again: a new document, wired too
		console.Mode = "typing";
		console.Change();
		await settle();
		const again = manager.Get(EngineConsoleId)!.Controller<DevConsoleController>("Console");
		expect(again).not.toBe(controller);
		again.Input("stat unit");
		again.KeyDown("Enter");
		expect(console.Submit).toHaveBeenLastCalledWith("stat unit");
		screens.Dispose();
	});

	it("draws the stat overlays a few times a second while any is on", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const { manager, screens, Give } = Make();
			const console = Console();
			Give(console);
			console.Shown.add("fps");
			console.Change();
			await settle();
			const stats = manager.Get(EngineStatsId)!.Controller<StatOverlayController>("Stats");
			expect(stats.Panels.map((panel) => panel.Name)).toEqual(["fps", "unit"]);
			expect(stats.TargetMs).toBe(3);
			console.Change(); // already drawing: one timer
			vi.advanceTimersByTime(StatsEveryMs);
			await settle();
			expect(console.Panels).toHaveBeenCalledTimes(2);
			console.Manager.Variable = () => undefined;
			vi.advanceTimersByTime(StatsEveryMs);
			await settle();
			expect(stats.TargetMs).toBeCloseTo(1000 / 600);
			console.Shown.clear();
			console.Change();
			await settle();
			expect(manager.IsShown(EngineStatsId)).toBe(false);
			vi.advanceTimersByTime(StatsEveryMs * 4);
			expect(console.Panels).toHaveBeenCalledTimes(3);
			screens.Dispose();
		}
		finally {
			vi.useRealTimers();
		}
	});
});
