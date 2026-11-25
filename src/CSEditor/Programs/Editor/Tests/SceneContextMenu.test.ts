// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { expect, it, vi } from "vitest";
import { UseSceneContextMenu } from "../UIComponents/SceneContextMenu";

it("anchors a keyboard menu without an HTML trigger and dispatches the focused action", async () => {
	const run = vi.fn();
	const view = mount(defineComponent({
		setup() {
			const context = UseSceneContextMenu(run);
			return () => h("div", [
				h("svg", { tabindex: 0, onKeydown: (event: KeyboardEvent) => context.Open(event, false, false) }),
				context.Render(),
			]);
		},
	}), { attachTo: document.body });
	const root = document.createElement("div");
	root.className = "win-root";
	document.body.append(root);
	try {
		await view.get("svg").trigger("keydown", { key: "ContextMenu" });
		await flushPromises();
		const menu = root.querySelector<HTMLElement>('[role="menu"]')!;
		expect(menu.style.left).toBe("0px");
		expect(menu.style.top).toBe("0px");
		const first = menu.querySelector("button")!;
		expect(document.activeElement).toBe(first);
		const arrow = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
		expect(first.dispatchEvent(arrow)).toBe(false);
		const focused = document.activeElement as HTMLButtonElement;
		expect(focused.textContent).toBe("Frame All");
		focused.click();
		await flushPromises();
		expect(run.mock.calls).toEqual([["frame-all"]]);
		expect(root.querySelector('[role="menu"]')).toBeNull();
	} finally {
		view.unmount();
		root.remove();
	}
});
