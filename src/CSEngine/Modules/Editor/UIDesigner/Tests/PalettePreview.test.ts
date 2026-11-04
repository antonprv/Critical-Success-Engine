// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { BuiltInWidgets } from "@cse/ui";
import PalettePreview from "../Source/PalettePreview.vue";

vi.mock("@cse/ui", async (original) => ({ ...await original<object>(), WinLayoutView: { template: '<div class="preview-document" />', props: ["document", "width", "height"] } }));

describe("palette thumbnails", () => {
	it("creates documents only while visible, fits the available tile and disconnects observers", async () => {
		let intersect!: (entries: { isIntersecting: boolean; }[]) => void;
		let resized!: () => void;
		const disconnect = vi.fn();
		vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof intersect) { intersect = callback; } observe = vi.fn(); disconnect = disconnect; });
		vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resized = callback; } observe = vi.fn(); disconnect = disconnect; });
		const wrapper = mount(PalettePreview, { props: { type: "button", widgets: BuiltInWidgets } });
		expect(wrapper.find(".preview-document").exists()).toBe(false);
		Object.defineProperties(wrapper.element, { clientWidth: { value: 48 }, clientHeight: { value: 32 } });
		resized(); intersect([{ isIntersecting: true }]); await nextTick();
		expect(wrapper.get(".preview-document").attributes("style")).toContain("scale(");
		intersect([{ isIntersecting: false }]); await nextTick();
		expect(wrapper.find(".preview-document").exists()).toBe(false);
		intersect([{ isIntersecting: true }]); await nextTick();
		wrapper.unmount(); expect(disconnect).toHaveBeenCalledTimes(2);
	});
	it.each(["q-tab", "q-step", "q-timeline-entry", "q-uploader-add-trigger"])("previews %s inside its required host", async (type) => {
		let intersect!: (entries: { isIntersecting: boolean; }[]) => void;
		vi.stubGlobal("ResizeObserver", undefined);
		vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof intersect) { intersect = callback; } observe = vi.fn(); disconnect = vi.fn(); });
		const wrapper = mount(PalettePreview, { props: { type, widgets: BuiltInWidgets } });
		intersect([{ isIntersecting: true }]); await nextTick();
		expect(wrapper.find(".preview-document").exists()).toBe(true);
		wrapper.unmount();
	});

	it("leaves an empty thumbnail where visibility observation is unavailable", () => {
		vi.stubGlobal("IntersectionObserver", undefined);
		vi.stubGlobal("ResizeObserver", undefined);
		const wrapper = mount(PalettePreview, { props: { type: "button", widgets: BuiltInWidgets } });
		expect(wrapper.find(".preview-document").exists()).toBe(false); wrapper.unmount();
	});
});
