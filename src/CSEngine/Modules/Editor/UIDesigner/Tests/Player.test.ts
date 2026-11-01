// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { CreateNode, DefaultTailwindTheme, NewLayout, SerializeLayout, WidgetType, WinKit, WinTheme } from "@cse/ui";
import PlayerView from "../Source/PlayerView.vue";
import type { PlayerLaunch } from "../Source/UiPlayer";

function Payload(theme: unknown = null): PlayerLaunch {
	const layout = NewLayout("Hud");
	layout.Root.Children!.push(CreateNode(WidgetType.Button, "Button1", 16, 16));
	return { layout: SerializeLayout(layout), theme, bounds: { x: 0, y: 0, width: 100, height: 80 } };
}

describe("PlayerView", () => {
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
			data: { type: "cse-player", payload: Payload({ Kit: WinKit.Craft, Theme: WinTheme.XpBlue, Tailwind: DefaultTailwindTheme }) },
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
		window.cse = undefined;
	});
});

describe("PlayerMain", () => {
	it("mounts into the page when the player element is there, and skips a page without one", async () => {
		document.body.innerHTML = '<div id="player"></div>';
		vi.resetModules();
		await import("../Source/PlayerMain.ts");
		expect(document.getElementById("player")!.childElementCount).toBeGreaterThan(0);
		document.body.innerHTML = "";
		vi.resetModules();
		await import("../Source/PlayerMain.ts");
		expect(document.getElementById("player")).toBeNull();
	});
});
