// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import WinLayoutView from "../Source/Documents/WinLayoutView.vue";
import { CreateNode, NewLayout, EWidgetType } from "../Source/Documents/Layout";
import { CSUiDocument } from "../Source/Documents/UiDocument";
import type { WindowController } from "../Source/Controls/WindowController";

describe("a desktop in a UI document", () => {
	it("lets its windows keep their own position so they can be dragged", () => {
		const layout = NewLayout("Desk");
		const desktop = CreateNode(EWidgetType.Desktop, "Workspace", 0, 0);
		const window = CreateNode(EWidgetType.Window, "Panel", 24, 36);
		desktop.Children = [window];
		layout.Root.Children = [desktop];
		const document = new CSUiDocument(layout);
		expect(document.Controller<WindowController>("Panel")).toMatchObject({ X: 24, Y: 36 });
		const view = mount(WinLayoutView, { props: { document } });
		expect(view.get('[data-name="Panel"]').classes()).toContain("win-layout__node--floating");
		expect(view.get('[aria-label="Window"]').attributes("style")).toContain("left: 24px");
		view.unmount();
	});
});
