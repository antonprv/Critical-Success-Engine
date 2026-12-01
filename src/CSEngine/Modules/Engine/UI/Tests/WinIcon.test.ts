// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import WinIcon from "../Source/Components/WinIcon.vue";

it("renders the shared Material Icons font with semantic subsystem identity", () => {
	const icon = mount(WinIcon, { props: { name: "view_in_ar", subsystem: "render" } });
	expect(icon.element.tagName).toBe("SPAN");
	expect(icon.classes()).toContain("win-icon");
	expect(icon.classes()).toContain("material-icons");
	expect(icon.attributes("data-icon")).toBe("view_in_ar");
	expect(icon.attributes("data-subsystem")).toBe("render");
	expect(icon.attributes("aria-hidden")).toBe("true");
});

it("defaults custom icons to the neutral custom subsystem", () => {
	const icon = mount(WinIcon, { props: { name: "extension" } });
	expect(icon.attributes("data-subsystem")).toBe("custom");
});
