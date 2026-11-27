// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import type { App } from "vue";
import { describe, expect, it, vi } from "vitest";
import { CreateNode, DefaultTailwindTheme, NewLayout, SerializeLayout, EWidgetType, EWinKit, EWinTheme } from "@cse/ui";
import PlayerView from "../Source/PlayerView.vue";
import type { PlayerLaunch } from "../Source/UiPlayer";

function Payload(theme: unknown = null): PlayerLaunch {
	const layout = NewLayout("Hud");
	layout.Root.Children!.push(CreateNode(EWidgetType.Button, "Button1", 16, 16));
	return { layout: SerializeLayout(layout), theme, bounds: { x: 0, y: 0, width: 100, height: 80 } };
}

describe("PlayerView", () => {
	it("keeps the newest asynchronous run, disposes replaced styles and preserves the last working preview on errors", async () => {
		const wrapper = mount(PlayerView, { attachTo: document.body });
		const send = (payload: PlayerLaunch) => window.dispatchEvent(new MessageEvent("message", { data: {type:"cse-player",payload} }));
		const components = (style: string) => ({ Modules: {}, Entries: [], Styles: [style] });
		const broken = {Modules:{"Bad.vue":"throw 'Component failed'"},Entries:["Bad.vue"],Styles:[]};
		send({...Payload(),run:0,components:broken});
		send({...Payload(),run:1,components:components(".older-play{}")});
		send({...Payload(),run:2,components:components(".newer-play{}")});
		await flushPromises();
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true);
		expect(document.head.textContent).not.toContain(".older-play{}"); expect(document.head.textContent).toContain(".newer-play{}");
		send({...Payload(),run:3,layout:"invalid",components:components(".broken-play{}")}); await flushPromises();
		expect(wrapper.get('[role="alert"]').text()).toContain("Could not load preview");
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true); expect(document.head.textContent).not.toContain(".broken-play{}");
		send({...Payload(),run:4}); await flushPromises();
		expect(wrapper.find('[role="alert"]').exists()).toBe(false); expect(document.head.textContent).not.toContain(".newer-play{}");
		send({...Payload(),run:5,components:broken}); await flushPromises(); expect(wrapper.get('[role="alert"]').text()).toContain("Component failed");
		send({...Payload(),run:5,components:components(".unmounted-play{}")}); wrapper.unmount(); await flushPromises();
		expect(document.head.textContent).not.toContain(".unmounted-play{}");
	});
	it("keeps input across resize updates, uses the screen size, and resets only a new run or layout", async () => {
		const layout = NewLayout("Portrait");
		layout.Root.Children!.push(CreateNode(EWidgetType.TextBox, "Name", 16, 16));
		const launch: PlayerLaunch = { ...Payload(), layout: SerializeLayout(layout), run: 1, viewport: { width: 390, height: 844 } };
		const send = async (payload: PlayerLaunch) => {
			window.dispatchEvent(new MessageEvent("message", { data: { type: "cse-player", payload } }));
			await nextTick();
		};
		const wrapper = mount(PlayerView, { attachTo: document.body });
		await send(launch);
		expect(wrapper.get(".win-layout").attributes("style")).toContain("width: 390px; height: 844px");
		await wrapper.get('[data-name="Name"] input').setValue("Keep this");
		await send({ ...launch, bounds: { x: 20, y: 40, width: 195, height: 422 } });
		expect((wrapper.get('[data-name="Name"] input').element as HTMLInputElement).value).toBe("Keep this");
		await send({ ...launch, run: 2 });
		expect((wrapper.get('[data-name="Name"] input').element as HTMLInputElement).value).toBe("");
		layout.Root.Children![0]!.Props["Text"] = "Fresh layout";
		await send({ ...launch, run: 2, layout: SerializeLayout(layout) });
		expect((wrapper.get('[data-name="Name"] input').element as HTMLInputElement).value).toBe("Fresh layout");
		wrapper.unmount();
		await send(launch);
	});

	it("accepts a layout delivered synchronously by the host before mounting", () => {
		window.cse = { designer: { OnPlayerLayout: (handler: (payload: PlayerLaunch) => void) => handler(Payload()) } } as never;
		const wrapper = mount(PlayerView, { attachTo: document.body });
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true);
		wrapper.unmount();
		delete window.cse;
	});

	it("ignores unrelated messages and shows a posted layout in the posted theme", async () => {
		const wrapper = mount(PlayerView, { attachTo: document.body });
		window.dispatchEvent(new MessageEvent("message", { data: null }));
		window.dispatchEvent(new MessageEvent("message", { data: { type: "nope" } }));
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(false);
		window.dispatchEvent(new MessageEvent("message", { data: { type: "cse-player", payload: Payload() } }));
		await nextTick();
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true);
		const box = wrapper.get(".ui-player").element as HTMLElement;
		Object.defineProperty(box, "clientWidth", { configurable: true, value: 400 });
		Object.defineProperty(box, "clientHeight", { configurable: true, value: 200 });
		window.dispatchEvent(new Event("resize"));
		await nextTick();
		expect(wrapper.get(".ui-player__fit").attributes("style")).toContain("scale(0.4)");
		window.dispatchEvent(new MessageEvent("message", {
			data: { type: "cse-player", payload: Payload({ Kit: EWinKit.Craft, Theme: EWinTheme.XpBlue, Tailwind: DefaultTailwindTheme }) },
		}));
		await nextTick();
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true);
		wrapper.unmount();
	});

	it("takes the layout from the desktop host and ignores a host that cannot deliver one", async () => {
		let apply: ((payload: PlayerLaunch) => void) | undefined;
		window.cse = { designer: { OnPlayerLayout: (handler: (payload: PlayerLaunch) => void) => { apply = handler; } } } as never;
		const wrapper = mount(PlayerView, { attachTo: document.body });
		apply!(Payload());
		await nextTick();
		expect(wrapper.find('[data-name="Button1"]').exists()).toBe(true);
		wrapper.unmount();
		window.cse = { designer: {} } as never;
		const missing = mount(PlayerView, { attachTo: document.body });
		expect(missing.find('[data-name="Button1"]').exists()).toBe(false);
		missing.unmount();
		window.cse = { designer: { OnPlayerLayout: "nope" } } as never;
		const wrong = mount(PlayerView, { attachTo: document.body });
		expect(wrong.find('[data-name="Button1"]').exists()).toBe(false);
		wrong.unmount();
		delete window.cse;
	});
});

describe("PlayerMain", () => {
	it("mounts into the page when the player element is there, and skips a page without one", async () => {
		document.body.innerHTML = '<div id="player"></div>';
		vi.resetModules();
		let app: App | undefined;
		vi.doMock("vue", async (importOriginal) => {
			const vue = await importOriginal<typeof import("vue")>();
			return { ...vue, createApp: (...args: Parameters<typeof vue.createApp>) => {
				app = vue.createApp(...args);
				return app;
			} };
		});
		try {
			await import("../Source/PlayerMain.ts");
			expect(document.getElementById("player")!.childElementCount).toBeGreaterThan(0);
		} finally {
			app?.unmount();
			vi.doUnmock("vue");
			document.body.innerHTML = "";
		}
		vi.resetModules();
		await import("../Source/PlayerMain.ts");
		expect(document.getElementById("player")).toBeNull();
	});
});
