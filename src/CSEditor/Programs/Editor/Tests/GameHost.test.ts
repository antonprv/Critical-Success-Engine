// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import GameHost from "../UIComponents/GameHost.vue";

it("keeps one isolated game while hidden and destroys it when cleared", async () => {
	const view = mount(GameHost, { props: { url: "http://127.0.0.1:4321/", active: true } });
	const frame = view.get("iframe");
	expect(frame.attributes("credentialless")).toBeDefined();
	expect(frame.attributes("allow")).toContain("cross-origin-isolated");
	expect(frame.attributes("title")).toBe("Game preview");
	await view.setProps({ active: false });
	expect(view.get("iframe").element).toBe(frame.element);
	expect(view.get("iframe").attributes("style")).toContain("display: none");
	await view.setProps({ active: true });
	expect(view.get("iframe").element).toBe(frame.element);
	await view.setProps({ url: "" });
	expect(view.find("iframe").exists()).toBe(false);
	await view.setProps({ url: "https://example.com/" });
	expect(view.find("iframe").exists()).toBe(false);
	view.unmount();
});
