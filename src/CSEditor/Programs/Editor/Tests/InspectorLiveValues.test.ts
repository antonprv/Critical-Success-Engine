// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import InspectorPane from "../UIComponents/InspectorPane.vue";

it("shows live values as read-only output beside the authored fields", async () => {
	const rows = JSON.stringify([
		{ Name: "Player", Declared: "Player", Editable: false, Text: "comp", Kind: "component" },
		{ Name: "Health", Declared: "Player.health", Editable: true, Text: "100" },
	]);
	const root = document.createElement("div");
	root.className = "win-root";
	document.body.append(root);
	const pane = mount(InspectorPane, { attachTo: root, props: { rows, liveFields: JSON.stringify([["Player.health", 0], ["Other.health", 9]]) } });
	try {
		expect(pane.findAll("output").map(output => output.text())).toEqual(["0"]);
		expect(pane.findAll("input").some(input => input.element.value === "100")).toBe(true);
		expect(pane.emitted("edit")).toBeUndefined();
		await pane.setProps({ liveFields: JSON.stringify([["Player.health", { levels: [0, { enabled: false }] }]]) });
		expect(pane.get('details[aria-label="Health"]').text()).toContain("levels");
		expect(pane.get('output[aria-label="Health.levels.1.enabled"]').text()).toBe("false");
		expect(pane.findAll("input").some(input => input.element.value === "100")).toBe(true);
		expect(pane.emitted("edit")).toBeUndefined();
		await pane.setProps({ liveFields: "[]" });
		expect(pane.find("output").exists()).toBe(false);
	} finally { pane.unmount(); root.remove(); }
});
