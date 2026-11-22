// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import InspectorPane from "../UIComponents/InspectorPane.vue";

it("names the inspector add command in plain words", () => {
	const pane = mount(InspectorPane);
	const add = pane.get("button.editor-inspector__add-button");
	expect(add.text()).toBe("Add component…");
	pane.unmount();
});
