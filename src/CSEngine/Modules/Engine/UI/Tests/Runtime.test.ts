// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSChannelHub } from "@cse/core/Engine/Core/Channels";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { LabelController } from "../Source/Controls/LabelController";
import type { ButtonController } from "../Source/Controls/ButtonController";
import { CreateNode, NewLayout, SerializeLayout, EWidgetType } from "../Source/Documents/Layout";
import { CSUiDocument } from "../Source/Documents/UiDocument";
import { CSUiManager } from "../Source/Documents/UiManager";
import { EActionType, Actions, EGraphNodeKind, VariableEvent, EVariableKind } from "../Source/Documents/Graph";
import { GameUi, UiChannel } from "../Source/Runtime/GameUi";
import { UiHostBridge } from "../Source/Runtime/UiHostBridge";

/** A HUD: a label and a button. */
function Hud(): string {
	const layout = NewLayout("Hud");
	layout.Root.Children!.push({ ...CreateNode(EWidgetType.Label, "Coins", 10, 10), Props: { Text: "Coins: 0", FontSize: 14, Bold: true } }, CreateNode(EWidgetType.Button, "Restart", 10, 40));
	return SerializeLayout(layout);
}

/** Two hubs wired to each other, as the engine's threads are (game logic <-> page). */
function Wire(): { game: CSChannelHub; page: CSChannelHub; } {
	const game = new CSChannelHub();
	const page = new CSChannelHub();
	game.Connect((channel, payload) => page.Deliver(channel, structuredClone(payload)));
	page.Connect((channel, payload) => game.Deliver(channel, structuredClone(payload)));
	return { game, page };
}

// Timers, then two animation frames: a window that closes leaves through a
// transition, which Vue finishes on the frame after next.
const settle = async () => {
	for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
	for (let i = 0; i < 2; i++) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
	await nextTick();
};

describe("labels are live widgets", () => {
	it("a label has a controller: scripts change its text and visibility", () => {
		const layout = NewLayout("x");
		layout.Root.Children!.push(CreateNode(EWidgetType.Label, "Title", 0, 0));
		const document = new CSUiDocument(layout);
		const label = document.Controller<LabelController>("Title");
		expect(label.Label).toBe("Label");
		Actions.SetText(document, "Title", "Hello");
		expect(label.Label).toBe("Hello");
		expect(new LabelController().Label).toBe("");
	});
});

describe("GameUi (the game thread's side of the UI plugin)", () => {
	it("posts commands for the page: show, hide, toggle, text, visibility, enabled", () => {
		const channels = new CSChannelHub();
		const sent: unknown[] = [];
		channels.Connect((channel, payload) => { expect(channel).toBe(UiChannel); sent.push(payload); });
		const ui = new GameUi(channels);
		ui.Show("Hud");
		ui.SetText("Hud", "Coins", "Coins: 3");
		ui.SetVisible("Hud", "Restart", false);
		ui.SetEnabled("Hud", "Restart", true);
		ui.Toggle("Map");
		ui.Hide("Hud");
		expect(sent).toEqual([
			{ op: "show", id: "Hud" }, { op: "set-text", id: "Hud", widget: "Coins", text: "Coins: 3" },
			{ op: "set-visible", id: "Hud", widget: "Restart", visible: false }, { op: "set-enabled", id: "Hud", widget: "Restart", enabled: true },
			{ op: "toggle", id: "Map" }, { op: "hide", id: "Hud" },
		]);
		// channels without PostLatest (a stand-in): a widget's state goes as any message
		const posted: unknown[] = [];
		const plain = new GameUi({ Post: (_channel, payload) => posted.push(payload), On: () => () => undefined });
		plain.SetText("Hud", "Coins", "4");
		expect(posted).toEqual([{ op: "set-text", id: "Hud", widget: "Coins", text: "4" }]);
	});

	it("across threads, a widget's state not sent yet keeps only its newest value, in the place of the first", async () => {
		const channels = new CSChannelHub();
		const batches: Parameters<Parameters<CSChannelHub["ConnectBatched"]>[0]>[0][] = [];
		channels.ConnectBatched((batch) => batches.push(batch));
		const ui = new GameUi(channels);
		ui.Show("Hud"); // a first batch, not taken yet
		await Promise.resolve();
		ui.SetText("Hud", "Coins", "1");
		ui.Hide("Map");
		ui.SetText("Hud", "Coins", "2");
		ui.SetText("Hud", "Time", "9");
		await Promise.resolve();
		expect(batches).toHaveLength(1);
		channels.Receive({ Numbers: Float64Array.of(-1), Chars: new Uint16Array(), Bytes: new Uint8Array() });
		const page: unknown[] = [];
		const other = new CSChannelHub();
		other.On(UiChannel, (payload) => page.push(payload));
		other.Receive(batches[1]!);
		expect(page).toEqual([
			{ op: "set-text", id: "Hud", widget: "Coins", text: "2" }, { op: "hide", id: "Map" },
			{ op: "set-text", id: "Hud", widget: "Time", text: "9" },
		]);
	});

	it("On listens to a widget's event once per kind, calls every handler, and stops when they unsubscribe; errors from the page are reported", () => {
		const channels = new CSChannelHub();
		const sent: unknown[] = [];
		channels.Connect((_channel, payload) => sent.push(payload));
		const ui = new GameUi(channels);
		const a = vi.fn();
		const b = vi.fn();
		const offA = ui.On("Hud", "Restart", "click", a);
		ui.On("Hud", "Restart", "click", b);
		expect(sent).toEqual([{ op: "listen", id: "Hud", widget: "Restart", event: "click" }]);
		channels.Deliver(UiChannel, { op: "event", id: "Hud", widget: "Restart", event: "click", args: [] });
		channels.Deliver(UiChannel, { op: "event", id: "Hud", widget: "Other", event: "click", args: [] });
		offA();
		channels.Deliver(UiChannel, { op: "event", id: "Hud", widget: "Restart", event: "click", args: [1] });
		expect(a).toHaveBeenCalledTimes(1);
		expect(b.mock.calls).toEqual([[], [1]]);
		const errors: string[] = [];
		ui.Events.On("error", (message) => errors.push(message));
		channels.Deliver(UiChannel, { op: "error", message: "No UI document \"Nope\" in the manifest" });
		expect(errors).toEqual(['No UI document "Nope" in the manifest']);
	});
});

describe("UiHostBridge (the page's side): commands from the game reach the UI documents", () => {
	function Make() {
		const { game, page } = Wire();
		const manager = new CSUiManager({ Manifest: { FileVersion: 1, Documents: [{ Id: "Hud", Path: "Hud.ui.json", Script: "" }] }, Load: async () => Hud() });
		const bridge = new UiHostBridge(manager, page);
		return { ui: new GameUi(game), manager, bridge };
	}

	it("runs commands in order: show, then set text right away, though loading is asynchronous", async () => {
		const { ui, manager } = Make();
		ui.Show("Hud");
		ui.SetText("Hud", "Coins", "Coins: 5");
		ui.SetVisible("Hud", "Restart", false);
		await settle();
		const hud = manager.Get("Hud")!;
		expect(hud.Controller<LabelController>("Coins").Label).toBe("Coins: 5");
		expect(hud.Controller<ButtonController>("Restart").Visible).toBe(false);
		ui.SetEnabled("Hud", "Restart", false);
		ui.Toggle("Hud");
		await settle();
		expect(manager.IsShown("Hud")).toBe(false);
		ui.Toggle("Hud");
		await settle();
		ui.Hide("Hud");
		await settle();
		expect(manager.IsShown("Hud")).toBe(false);
	});

	it("changes of widgets apply at most once per display frame, the last one winning; their order around show and hide holds", async () => {
		const { ui, manager } = Make();
		ui.Show("Hud");
		await settle();
		const coins = manager.Get("Hud")!.Controller<LabelController>("Coins");
		const applied = vi.spyOn(Actions, "SetText");
		// a game running far above the display's rate: 1000 texts before the page draws
		for (let i = 0; i <= 1000; i++) ui.SetText("Hud", "Coins", `Coins: ${i}`);
		await settle();
		expect(applied).toHaveBeenCalledTimes(1);
		expect(coins.Label).toBe("Coins: 1000");
		// a change queued before a hide happens before it (not lost, not after it)
		ui.SetText("Hud", "Coins", "last");
		ui.Hide("Hud");
		await settle();
		expect([coins.Label, manager.IsShown("Hud")]).toEqual(["last", false]);
	});

	it("widget events go back to the game, also for documents shown after the game started listening", async () => {
		const { ui, manager } = Make();
		const clicked = vi.fn();
		ui.On("Hud", "Restart", "click", clicked);
		ui.Show("Hud");
		await settle();
		manager.Get("Hud")!.Controller<ButtonController>("Restart").PerformClick();
		expect(clicked).toHaveBeenCalledTimes(1);
		ui.Hide("Hud");
		ui.Show("Hud"); // shown again: listening goes on
		await settle();
		manager.Get("Hud")!.Controller<ButtonController>("Restart").PerformClick();
		expect(clicked).toHaveBeenCalledTimes(2);
	});

	it("a listen for a document that is already shown attaches at once; arguments that can't cross threads become text", async () => {
		const { ui, manager } = Make();
		ui.Show("Hud");
		await settle();
		const seen: unknown[][] = [];
		ui.On("Hud", "Coins", "custom", (...args) => seen.push(args));
		await settle();
		(manager.Get("Hud")!.Find("Coins")!.Controller as LabelController).Events.Emit("custom" as never, ...([1, "two", { three: 3 }, () => 4] as never[]));
		expect(seen).toEqual([[1, "two", { three: 3 }, "() => 4"]]);
	});

	it("what fails (an unknown document or widget) is reported to the game, and the next commands still run", async () => {
		const { ui, manager } = Make();
		const errors: string[] = [];
		ui.Events.On("error", (message) => errors.push(message));
		ui.Show("Nope");
		ui.SetText("Hud", "Coins", "x"); // Hud isn't shown
		ui.Show("Hud");
		ui.SetText("Hud", "Ghost", "x");
		await settle();
		expect(errors).toEqual(['No UI document "Nope" in the manifest', 'UI document "Hud" is not shown', 'No widget named "Ghost".']);
		expect(manager.IsShown("Hud")).toBe(true);
	});

	it("a command queued before Dispose doesn't run after it; a listen for another document leaves this one alone", async () => {
		const { ui, manager, bridge } = Make();
		const other = vi.fn();
		ui.On("Other", "Restart", "click", other);
		ui.Show("Hud");
		await settle();
		manager.Get("Hud")!.Controller<ButtonController>("Restart").PerformClick();
		expect(other).not.toHaveBeenCalled();
		// a command runs at once when nothing is pending (tasks continue synchronously); one queued behind another
		// is dropped by a Dispose meanwhile
		ui.Hide("Hud");
		expect(manager.IsShown("Hud")).toBe(false);
		ui.Show("Hud"); // queued behind the Hide's completion
		bridge.Dispose();
		await settle();
		expect(manager.IsShown("Hud")).toBe(false);
	});

	it("Dispose stops it", async () => {
		const { ui, manager, bridge } = Make();
		bridge.Dispose();
		ui.Show("Hud");
		await settle();
		expect(manager.IsShown("Hud")).toBe(false);
	});
});

describe("the UI plugin's modules", () => {
	it("UIGame gives the game its GameUi; UIHost draws the project's documents over the game, and goes away when unloaded", async () => {
		// Keep the manager, module base and dynamically loaded modules in one fresh module graph.
		vi.resetModules();
		const { CSModuleManager, Module, EModuleThread, EModuleLoadingPhase, EModuleType } = await import("@cse/core/modules");
		const { CSChannelHub: Hub } = await import("@cse/core/Engine/Core/Channels");
		const { h } = await import("vue");
		const page = CSModuleManager.Get();
		const engineChannels = new Hub();
		class FakeEngine extends Module {
			public readonly Channels = engineChannels;
			public readonly ProjectUi = { Manifest: { FileVersion: 1, Documents: [{ Id: "Hud", Path: "Hud.ui.json", Script: "" }] }, Components: {
				"Custom.vue": async () => { await new Promise((resolve) => setTimeout(resolve, 8)); return { default: { ui: { name: "Custom", category: "Game" }, render: () => h("span", { "data-project-host": "" }, "Project component") } }; },
			}, Load: async () => { const layout = JSON.parse(Hud()); layout.Root.Children.push({ ...CreateNode(EWidgetType.Label, "Custom", 0, 60), Type: "project:Custom", Props: {} }); return JSON.stringify(layout); } };
		}
		const descriptor = (Name: string, Load: () => Promise<{ default: new () => InstanceType<typeof Module>; }>) => ({ Name, Type: EModuleType.Runtime, LoadingPhase: EModuleLoadingPhase.Default, Thread: EModuleThread.Any, Dependencies: Name === "Engine" ? [] : ["Engine"], Load });
		page.Register(descriptor("Engine", async () => ({ default: FakeEngine })))
			.Register(descriptor("UIHost", () => import("../Source/Runtime/UiHostModule")))
			.Register(descriptor("UIGame", () => import("../Source/Runtime/GameUiModule")));
		document.body.innerHTML = '<canvas id="gameCanvas"></canvas><div id="ui"></div>';
		const host = await page.LoadModuleChecked<import("../Source/Runtime/UiHostModule").default>("UIHost");
		const layer = document.querySelector(".cse-ui-host")!;
		expect(layer.querySelector<HTMLElement>(".win-root")!.style.background).toBe("transparent");
		expect(layer.nextElementSibling?.id).toBe("ui"); // under the engine's own menus and HUD
		const { GetGameUi, GameUiInstaller, IGameUi } = await import("../Source/Runtime/GameUiModule");
		await page.LoadModuleChecked("UIGame");
		// a game reaches it through its contract: GameUiInstaller binds it
		const { ContainerBuilder } = await import("@cse/di");
		const container = new ContainerBuilder().Install(new GameUiInstaller()).Build();
		expect(container.Resolve(IGameUi)).toBe(GetGameUi());
		const sent: unknown[] = [];
		engineChannels.Connect((_c, payload) => { sent.push(payload); engineChannels.Deliver(UiChannel, payload); }); // one thread plays both sides
		GetGameUi().Show("Hud");
		await settle();
		expect(host.Manager.IsShown("Hud")).toBe(true);
		expect(layer.querySelector('[data-ui="Hud"] [data-name="Coins"]')?.textContent).toBe("Coins: 0");
		expect(layer.querySelector("[data-project-host]")?.textContent).toBe("Project component");
		page.UnloadModule("UIHost");
		expect(document.querySelector(".cse-ui-host")).toBeNull();
		expect(sent).toContainEqual({ op: "show", id: "Hud" });
	});

	it("on a page that offers its menu and loading screen, UIHost draws them as the engine's documents", async () => {
		vi.resetModules();
		const { CSModuleManager: Fresh, Module: Base, EModuleThread: Thread, EModuleLoadingPhase: Phase, EModuleType: Type } = await import("@cse/core/modules");
		const { CSChannelHub: Hub } = await import("@cse/core/Engine/Core/Channels");
		const { reactive } = await import("vue");
		const page = {
			State: reactive({ loading: { visible: true, label: "Starting workers…", fraction: 0.02 }, menu: { visible: false, mode: 0, scenes: [], currentSceneId: null }, hud: { visible: true, lines: [], bars: [] } }),
			Title: "T", Resume: vi.fn(), SelectScene: vi.fn(), IsStartMenu: () => true, UseDocumentScreens: vi.fn(), Pause: vi.fn(), SetTouchMode: vi.fn(),
		};
		class PageEngine extends Base {
			public readonly Channels = new Hub();
			// the project's theme: the Tailwind kit, dark
			public readonly ProjectUi = { Manifest: { FileVersion: 1, Documents: [] }, Load: async () => "", Theme: { Kit: "tailwind", Theme: "xp-blue", Tailwind: { Accent: "rose", Neutral: "stone", Dark: true, Radius: "lg" } } };
			public readonly PageUi = page;
		}
		const modules = Fresh.Get();
		modules.Register({ Name: "Engine", Type: Type.Runtime, LoadingPhase: Phase.Default, Thread: Thread.Any, Load: async () => ({ default: PageEngine }) })
			.Register({ Name: "UIHost", Type: Type.Runtime, LoadingPhase: Phase.Default, Thread: Thread.Any, Dependencies: ["Engine"], Load: () => import("../Source/Runtime/UiHostModule") });
		document.body.innerHTML = "";
		await modules.LoadModuleChecked("UIHost");
		await settle();
		expect(page.UseDocumentScreens).toHaveBeenCalled();
		// the documents are drawn in the project's theme
		expect(document.querySelector(".cse-ui-host .win-kit--tailwind")).not.toBeNull();
		expect(document.querySelector('[data-ui="EngineLoading"] [data-name="Status"]')?.textContent).toBe("Starting workers…");
		page.State.loading.visible = false;
		page.State.menu.visible = true;
		await settle();
		// A button presses like a real one: pointer down, then up over it.
		const button = document.querySelector('[data-ui="EnginePauseMenu"] [data-name="SettingsButton"] button')!;
		button.dispatchEvent(new MouseEvent("pointerdown", { button: 0, bubbles: true }));
		button.dispatchEvent(new MouseEvent("pointerup", { button: 0, bubbles: true }));
		await settle();
		expect(document.querySelector('[data-ui="EngineSettings"]')).not.toBeNull(); // the menu's Settings opens the settings
		const controls = document.querySelector('[data-ui="EngineSettings"] [data-name="ControlsButton"] button')!;
		controls.dispatchEvent(new MouseEvent("pointerdown", { button: 0, bubbles: true }));
		controls.dispatchEvent(new MouseEvent("pointerup", { button: 0, bubbles: true }));
		await settle();
		expect(document.querySelector('[data-ui="EngineControls"]')).not.toBeNull(); // and the settings' Controls, the controls
		const pressButton = (element: Element) => {
			element.dispatchEvent(new MouseEvent("pointerdown", { button: 0, bubbles: true }));
			element.dispatchEvent(new MouseEvent("pointerup", { button: 0, bubbles: true }));
		};
		pressButton(document.querySelector('[data-ui="EngineControls"] [data-name="ArrangeButton"] button')!);
		await settle();
		expect(document.querySelector('[data-ui="EngineControls"]')).toBeNull(); // it steps aside...
		expect(document.querySelector(".cse-touch--arranging")).not.toBeNull(); // ...for arranging the touch controls
		pressButton([...document.querySelectorAll(".cse-touch__toolbar button")].find((b) => b.textContent === "Done")!);
		await settle();
		expect(document.querySelector(".cse-touch")).toBeNull();
		expect(document.querySelector('[data-ui="EngineControls"]')).not.toBeNull(); // Done comes back to it
		modules.UnloadModule("UIHost");
	});

	it("without the engine's own UI mount, the layer is appended to the page", async () => {
		vi.resetModules();
		const { CSModuleManager: Fresh, Module: Base, EModuleThread: Thread, EModuleLoadingPhase: Phase, EModuleType: Type } = await import("@cse/core/modules");
		const { CSChannelHub: Hub } = await import("@cse/core/Engine/Core/Channels");
		class FakeEngine extends Base {
			public readonly Channels = new Hub();
			public readonly ProjectUi = { Manifest: { FileVersion: 1, Documents: [] }, Load: async () => "" };
		}
		const page = Fresh.Get();
		page.Register({ Name: "Engine", Type: Type.Runtime, LoadingPhase: Phase.Default, Thread: Thread.Any, Load: async () => ({ default: FakeEngine }) })
			.Register({ Name: "UIHost", Type: Type.Runtime, LoadingPhase: Phase.Default, Thread: Thread.Any, Dependencies: ["Engine"], Load: () => import("../Source/Runtime/UiHostModule") });
		document.body.innerHTML = "";
		await page.LoadModuleChecked("UIHost");
		expect(document.body.lastElementChild?.classList.contains("cse-ui-host")).toBe(true);
	});
});

describe("values, lists and loading screens", () => {
	/** A loading screen: a progress bar, a status label, a list. */
	function Loading(): string {
		const layout = NewLayout("Loading");
		layout.Root.Children!.push(
			CreateNode(EWidgetType.ProgressBar, "Progress", 10, 10), CreateNode(EWidgetType.Label, "Status", 10, 40),
			CreateNode(EWidgetType.ListBox, "Tips", 10, 70), CreateNode(EWidgetType.Slider, "Volume", 10, 200),
		);
		return SerializeLayout(layout);
	}

	function Make() {
		const { game, page } = Wire();
		const manager = new CSUiManager({ Manifest: { FileVersion: 1, Documents: [{ Id: "Loading", Path: "Loading.ui.json", Script: "" }] }, Load: async () => Loading() });
		new UiHostBridge(manager, page);
		return { ui: new GameUi(game), manager };
	}

	it("GameUi posts values and items; the page puts them on the widgets", async () => {
		const sent: unknown[] = [];
		const channels = new CSChannelHub();
		channels.Connect((_c, payload) => sent.push(payload));
		new GameUi(channels).SetValue("Loading", "Progress", 40);
		new GameUi(channels).SetItems("Loading", "Tips", ["Jump with Space"]);
		expect(sent).toEqual([{ op: "set-value", id: "Loading", widget: "Progress", value: 40 }, { op: "set-items", id: "Loading", widget: "Tips", items: ["Jump with Space"] }]);

		const { ui, manager } = Make();
		ui.Show("Loading");
		ui.SetValue("Loading", "Progress", 40);
		ui.SetValue("Loading", "Volume", 7);
		ui.SetItems("Loading", "Tips", ["Jump with Space", "Esc opens the menu"]);
		await settle();
		const screen = manager.Get("Loading")!;
		expect(screen.Controller<{ Value: number; }>("Progress").Value).toBe(40);
		expect(screen.Controller<{ Value: number; }>("Volume").Value).toBe(7);
		expect(screen.Controller<{ Items: { text: string; }[]; }>("Tips").Items.map((i) => i.text)).toEqual(["Jump with Space", "Esc opens the menu"]);
	});

	it("a widget without a value or without items says so", async () => {
		const { ui } = Make();
		const errors: string[] = [];
		ui.Events.On("error", (message) => errors.push(message));
		ui.Show("Loading");
		ui.SetValue("Loading", "Status", 1);
		ui.SetItems("Loading", "Progress", ["x"]);
		await settle();
		expect(errors).toEqual(['Widget "Status" has no value', 'Widget "Progress" has no items']);
	});

	it("LoadingScreen: show any document with a progress bar, drive it with a fraction (as a percentage), change its status, hide it", async () => {
		const { LoadingScreen } = await import("../Source/Runtime/LoadingScreen");
		const { ui, manager } = Make();
		const loading = new LoadingScreen(ui, "Loading");
		loading.Show("Loading the level");
		loading.SetProgress(0.256);
		await settle();
		const screen = manager.Get("Loading")!;
		expect(screen.Controller<{ Value: number; }>("Progress").Value).toBe(26);
		expect(screen.Controller<LabelController>("Status").Label).toBe("Loading the level");
		expect(loading.Progress).toBe(0.256);
		loading.SetProgress(2); // clamped
		loading.SetProgress(-1);
		loading.SetLabel("Spawning");
		await settle();
		expect(screen.Controller<{ Value: number; }>("Progress").Value).toBe(0);
		expect(screen.Controller<LabelController>("Status").Label).toBe("Spawning");
		loading.Hide();
		await settle();
		expect(manager.IsShown("Loading")).toBe(false);
	});

	it("LoadingScreen sends a value or a label only when it changes, and takes other widget names", () => {
		const sent: unknown[] = [];
		const channels = new CSChannelHub();
		channels.Connect((_c, payload) => sent.push(payload));
		return import("../Source/Runtime/LoadingScreen").then(({ LoadingScreen }) => {
			const loading = new LoadingScreen(new GameUi(channels), "Splash", { Bar: "Bar", Label: "Text" });
			loading.Show();
			loading.SetProgress(0.5);
			loading.SetProgress(0.501); // still 50%
			loading.SetLabel("a");
			loading.SetLabel("a");
			expect(sent).toEqual([
				{ op: "show", id: "Splash" }, { op: "set-value", id: "Splash", widget: "Bar", value: 50 }, { op: "set-text", id: "Splash", widget: "Text", text: "a" },
			]);
		});
	});
});

describe("variables: a component's parameters reach the document's graph", () => {
	/** A HUD whose graph shows its Coins variable in a label. */
	function CoinsHud(): string {
		const layout = NewLayout("Hud");
		layout.Root.Children!.push(CreateNode(EWidgetType.Label, "Coins", 10, 10));
		layout.Graph = {
			Variables: [{ Name: "Coins", Kind: EVariableKind.Number, Default: 0 }],
			Nodes: [
				{ Id: "e", Kind: EGraphNodeKind.Event, Type: VariableEvent, X: 0, Y: 0, Params: { Variable: "Coins" } },
				{ Id: "a", Kind: EGraphNodeKind.Action, Type: EActionType.SetText, X: 0, Y: 0, Params: { Widget: "Coins", Text: "Coins: {Coins}" } },
			],
			Links: [{ From: "e", To: "a" }],
		};
		return SerializeLayout(layout);
	}

	it("GameUi posts a variable only when its value changes (a component can set it every frame)", () => {
		const sent: unknown[] = [];
		const channels = new CSChannelHub();
		channels.Connect((_c, payload) => sent.push(payload));
		const ui = new GameUi(channels);
		ui.SetVariable("Hud", "Coins", 1);
		ui.SetVariable("Hud", "Coins", 1);
		ui.SetVariable("Menu", "Coins", 1); // another document: its own
		ui.SetVariable("Hud", "Coins", 2);
		expect(sent).toEqual([
			{ op: "set-variable", id: "Hud", name: "Coins", value: 1 }, { op: "set-variable", id: "Menu", name: "Coins", value: 1 },
			{ op: "set-variable", id: "Hud", name: "Coins", value: 2 },
		]);
	});

	it("the page keeps them for the document: set before it shows, while it shows, and again after it was hidden", async () => {
		const { game, page } = Wire();
		const manager = new CSUiManager({ Manifest: { FileVersion: 1, Documents: [{ Id: "Hud", Path: "Hud.ui.json", Script: "" }] }, Load: async () => CoinsHud() });
		new UiHostBridge(manager, page);
		const ui = new GameUi(game);
		ui.SetVariable("Hud", "Coins", 3); // not shown yet
		ui.Show("Hud");
		await settle();
		const coins = () => manager.Get("Hud")!.Controller<LabelController>("Coins").Label;
		expect(coins()).toBe("Coins: 3");
		ui.SetVariable("Hud", "Coins", 4);
		await settle();
		expect(coins()).toBe("Coins: 4");
		ui.Hide("Hud");
		ui.SetVariable("Hud", "Coins", 5);
		ui.Show("Hud");
		await settle();
		expect(coins()).toBe("Coins: 5");
		expect(manager.Variables("Hud")).toEqual({ Coins: 5 });
		expect(manager.Variables("Nothing")).toEqual({});
	});
});

describe("labels: wrapping, colour, alignment", () => {
	it("a label wraps its text, takes a colour and an alignment when its props say so; by default one line, the theme's colour, left", async () => {
		const { mount } = await import("@vue/test-utils");
		const { default: WinLayoutView } = await import("../Source/Documents/WinLayoutView.vue");
		const layout = NewLayout("x");
		layout.Root.Children!.push(
			{ ...CreateNode(EWidgetType.Label, "Hint", 0, 0), Props: { Text: "A long hint", Wrap: true, Color: "#ffffff", Align: "center" } },
			CreateNode(EWidgetType.Label, "Plain", 0, 30),
		);
		const view = mount(WinLayoutView, { props: { document: new CSUiDocument(layout) } });
		const hint = view.get('[data-name="Hint"] .win-layout__label').element as HTMLElement;
		expect([hint.style.whiteSpace, hint.style.color, hint.style.textAlign]).toEqual(["normal", "rgb(255, 255, 255)", "center"]);
		const plain = view.get('[data-name="Plain"] .win-layout__label').element as HTMLElement;
		expect([plain.style.whiteSpace, plain.style.color, plain.style.textAlign]).toEqual(["nowrap", "", "left"]);
		const { BuiltInWidgets } = await import("../Source/Documents/Widgets");
		expect(BuiltInWidgets.Get(EWidgetType.Label)!.Props.map((p) => p.Key)).toEqual(expect.arrayContaining(["Wrap", "Color", "Align"]));
	});
});
