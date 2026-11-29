// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { KitContextKey } from "../Source/Core/KitContext";
import { EWinKit } from "../Source/Core/Kits";
import WinNativeFrame from "../Source/Components/WinNativeFrame.vue";

describe("the themed native frame", () => {
	it("leaves the OS caption in charge and supports F11 without a second HTML caption", async () => {
		let fullscreen = false;
		const Command = vi.fn(async (command: string) => {
			if (command === "fullscreen") fullscreen = !fullscreen;
			return { Maximized: false, Fullscreen: fullscreen, NativeCaption: true, Backdrop: false };
		});
		vi.stubGlobal("cseWindow", { Command });
		const frame = mount(WinNativeFrame, { props: { title: "Native tool" }, slots: { default: "Client" } });
		try {
			await flushPromises();
			expect(frame.find("header").exists()).toBe(false);
			expect(frame.classes()).toContain("win-native-frame--native-caption");
			expect(frame.text()).toBe("Client");
			Command.mockClear();
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11", repeat: true }));
			expect(Command).not.toHaveBeenCalled();
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11", cancelable: true }));
			await flushPromises();
			expect(Command).toHaveBeenCalledWith("fullscreen");
			expect(frame.classes()).toContain("win-native-frame--fullscreen");
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11", cancelable: true }));
			await flushPromises();
			expect(frame.classes()).not.toContain("win-native-frame--fullscreen");
		} finally { frame.unmount(); }
		Command.mockClear();
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11" }));
		expect(Command).not.toHaveBeenCalled();
	});

	it("leaves browser tools alone, while a program can preview its frame without native buttons", async () => {
		const browser = mount(WinNativeFrame, { props: { title: "Browser" }, slots: { default: "Work" } });
		expect(browser.find(".win-native-frame").exists()).toBe(false);
		expect(browser.text()).toBe("Work"); browser.unmount();
		const preview = mount(WinNativeFrame, { props: { title: "Program", always: true } });
		expect(preview.find("button").exists()).toBe(false);
		const key = new KeyboardEvent("keydown", { key: "F11", cancelable: true });
		window.dispatchEvent(key);
		expect(key.defaultPrevented).toBe(false);
		await preview.get("header").trigger("dblclick");
		preview.unmount();
	});
	it("keeps only native window buttons beside the menu", async () => {
		const props = { title: "Workspace", always: true, controlsInMenu: true };
		const preview = mount(WinNativeFrame, { props, slots: { default: "Client area" } });
		expect(preview.find("header").exists()).toBe(false);
		expect(preview.get(".win-native-frame__body").text()).toBe("Client area");
		preview.unmount();

		const Command = vi.fn(async () => ({ Maximized: false, Fullscreen: false }));
		vi.stubGlobal("cseWindow", { Command });
		const frame = mount(WinNativeFrame, { props });
		try {
			const header = frame.get("header");
			expect(header.find(".win-window__title").exists()).toBe(false);
			await header.get('[aria-label="Close"]').trigger("click");
			expect(Command).toHaveBeenCalledWith("close");
		} finally {
			frame.unmount();
		}
	});
	it("uses native actions, refreshes external state changes and removes its listeners", async () => {
		let maximized = false, fullscreen = false;
		const Command = vi.fn(async (command: string) => {
			if (command === "maximize") maximized = !maximized;
			return { Maximized: maximized, Fullscreen: fullscreen };
		});
		vi.stubGlobal("cseWindow", { Command });
		const frame = mount(WinNativeFrame, { props: { title: "Tool" } });
		await flushPromises();
		expect(frame.find('[aria-label="Panel menu"]').exists()).toBe(false);
		await frame.get('[aria-label="Minimize"]').trigger("dblclick");
		await frame.get('[aria-label="Minimize"]').trigger("click");
		expect(Command).toHaveBeenCalledWith("minimize");
		await frame.get('[aria-label="Maximize"]').trigger("click"); await flushPromises();
		expect(frame.find('[aria-label="Restore"]').exists()).toBe(true);
		await frame.get('[aria-label="Restore"]').trigger("dblclick");
		await frame.get("header").trigger("dblclick"); await flushPromises();
		expect(frame.find('[aria-label="Maximize"]').exists()).toBe(true);
		await frame.get('[aria-label="Close"]').trigger("dblclick");
		await frame.get('[aria-label="Close"]').trigger("click");
		expect(Command).toHaveBeenCalledWith("close");
		window.dispatchEvent(new Event("blur")); await flushPromises();
		expect(frame.classes()).toContain("win-window--inactive");
		window.dispatchEvent(new Event("focus")); await flushPromises();
		expect(frame.classes()).not.toContain("win-window--inactive");
		fullscreen = true; window.dispatchEvent(new Event("resize")); await flushPromises();
		expect(frame.find("header").exists()).toBe(false);
		expect(frame.classes()).toContain("win-native-frame--fullscreen");
		frame.unmount(); Command.mockClear();
		window.dispatchEvent(new Event("resize")); expect(Command).not.toHaveBeenCalled();
	});
	it("selects native glass with the theme and disables it in fullscreen and on teardown", async () => {
		const kit = reactive({ Kit: EWinKit.Classic, Dark: false, Aero: false });
		let fullscreen = false;
		const Command = vi.fn(async (command: string) => ({ Maximized: false, Fullscreen: fullscreen, Backdrop: command === "aero" }));
		vi.stubGlobal("cseWindow", { Command });
		const frame = mount(WinNativeFrame, { props: { title: "Glass" }, global: { provide: { [KitContextKey as symbol]: kit } } });
		await flushPromises(); expect(frame.classes()).not.toContain("win-native-frame--aero");
		kit.Aero = true; await flushPromises(); expect(frame.classes()).toContain("win-native-frame--aero");
		fullscreen = true; window.dispatchEvent(new Event("resize")); await flushPromises();
		expect(frame.classes()).not.toContain("win-native-frame--aero");
		fullscreen = false; window.dispatchEvent(new Event("resize")); await flushPromises();
		expect(frame.classes()).toContain("win-native-frame--aero");
		frame.unmount(); expect(Command).toHaveBeenLastCalledWith("opaque");
	});
	it("puts the game's canvas in the frame's client area and restores it on shutdown", async () => {
		vi.stubGlobal("cseWindow", { Command: async () => ({ Maximized: false, Fullscreen: false }) });
		let resize!: () => void;
		const disconnect = vi.fn(), observe = vi.fn();
		vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback; } observe = observe; disconnect = disconnect; });
		const canvas = document.createElement("canvas"), next = document.createElement("span");
		document.body.append(canvas, next);
		const frame = mount(WinNativeFrame, { props: { title: "Game", canvas } });
		expect(frame.get(".win-native-frame__body").element.firstChild).toBe(canvas);
		expect(observe).toHaveBeenCalledWith(frame.get(".win-native-frame__body").element);
		resize(); await flushPromises();
		frame.unmount(); expect(disconnect).toHaveBeenCalledOnce();
		expect(canvas.parentNode).toBe(document.body); expect(canvas.nextSibling).toBe(next);
		canvas.remove(); next.remove();
	});
});
