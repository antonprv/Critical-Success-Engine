// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it } from "vitest";
import WinLayoutView from "../Source/Documents/WinLayoutView.vue";
import { CreateNode, NewLayout, WidgetType } from "../Source/Documents/Layout";
import { UiDocument } from "../Source/Documents/UiDocument";
import { DragWeights, PanelShown, SlotNodes, SplitController, SplitWeights } from "../Source/Controls/SplitController";
import type { WindowController } from "../Source/Controls/WindowController";

function Box(element: Element, width: number, height: number): void {
	(element as HTMLElement).getBoundingClientRect = () => ({ width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({}) });
}

describe("SplitController", () => {
	it("shares space evenly, then a sash moves only its pair and stops at the edges", () => {
		expect(SplitWeights(undefined, 3)).toEqual([1, 1, 1]);
		expect(SplitWeights([2, "no", 0, 4], 3)).toEqual([2, 4, 1]);
		expect(DragWeights([1, 1, 1], 0, 2, 0)).toEqual([0.16, 1, 1.84]);
		expect(DragWeights([], 0, 1, 0)).toEqual([0.16, 1.84]);
		expect(DragWeights([1, 1], 0, 1, 5)[0]).toBeCloseTo(1.84);
		expect(PanelShown(null)).toBe(true);
		expect(PanelShown({ Closed: true, Visible: true })).toBe(false);
		expect(PanelShown({ Visible: false })).toBe(false);
		expect(PanelShown({})).toBe(true);
		const fragment = { type: Symbol("fragment"), children: [{ type: "span" }] } as never;
		expect(SlotNodes([fragment, { type: "div" } as never])).toHaveLength(2);
		const split = new SplitController("horizontal", [1, 1]);
		const heard: number[][] = [];
		split.Events.On("weights", (weights) => heard.push(weights));
		split.MoveSash(0, 1, 0.25);
		expect(split.Weights[0]).toBeCloseTo(0.5);
		expect(split.Axis).toBe("horizontal");
		expect(heard).toHaveLength(1);
	});
});

describe("a split in a document", () => {
	it("tiles its children, gives a hidden panel's space away, and drags the sash", async () => {
		const layout = NewLayout("Panels");
		const split = CreateNode(WidgetType.Split, "Row", 0, 0);
		split.Props["Axis"] = "horizontal";
		split.Props["Weights"] = [1, 3];
		split.AnchorX = "stretch";
		split.AnchorY = "stretch";
		split.Right = 0;
		split.Bottom = 0;
		const left = CreateNode(WidgetType.Label, "Left", 0, 0);
		const right = CreateNode(WidgetType.Window, "Right", 0, 0);
		const box = CreateNode(WidgetType.GroupBox, "Box", 0, 0);
		split.Children = [left, right, box];
		layout.Root.Children = [split];
		const document = new UiDocument(layout);
		const weights: unknown[] = [];
		document.Events.On("widget-event", (_name, event, args) => { if (event === "weights") weights.push(args[0]); });
		const view = mount(WinLayoutView, { props: { document, width: 400, height: 200 }, attachTo: document.body ? undefined : undefined });
		await nextTick();
		expect(view.get('[data-name="Right"]').classes()).not.toContain("win-layout__node--floating");
		expect(view.findAll(".win-split__pane")).toHaveLength(3);
		const bar = view.get("[role=separator]");
		const panes = view.findAll(".win-split__pane");
		Box(panes[0]!.element, 100, 200);
		Box(panes[1]!.element, 300, 200);
		const press = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 10 });
		bar.element.dispatchEvent(press);
		expect(press.defaultPrevented).toBe(true);
		window.dispatchEvent(new PointerEvent("pointermove", { clientX: 200, clientY: 10 }));
		window.dispatchEvent(new PointerEvent("pointerup"));
		await nextTick();
		expect(document.Controller<SplitController>("Row").Weights[0]).toBeGreaterThan(1);
		expect(weights).toHaveLength(1);

		bar.element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 2, clientX: 0 }));
		Box(panes[0]!.element, 0, 0);
		Box(panes[1]!.element, 0, 0);
		bar.element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 0 }));

		document.Controller<SplitController>("Row").SetWeights([9]);
		await nextTick();
		document.Controller<WindowController>("Right").SetVisible(false);
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(2);
		document.Controller<WindowController>("Right").SetVisible(true);
		document.Controller<WindowController>("Right").RequestClose();
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(2);
		view.unmount();
	});

	it("draws nothing when it has no children", async () => {
		const layout = NewLayout("Empty");
		const split = CreateNode(WidgetType.Split, "Empty", 0, 0);
		delete split.Children;
		layout.Root.Children = [split];
		const document = new UiDocument(layout);
		expect(document.Controller<SplitController>("Empty").Weights).toEqual([]);
		const view = mount(WinLayoutView, { props: { document, width: 100, height: 100 } });
		await nextTick();
		expect(view.find(".win-split__pane").exists()).toBe(false);
		view.unmount();
	});

	it("a vertical split follows the pointer's Y", async () => {
		const layout = NewLayout("Stack");
		const split = CreateNode(WidgetType.Split, "Stack", 0, 0);
		split.Props["Axis"] = "vertical";
		const top = CreateNode(WidgetType.Label, "Top", 0, 0);
		const bottom = CreateNode(WidgetType.Label, "Bottom", 0, 0);
		split.Children = [top, bottom];
		layout.Root.Children = [split];
		const document = new UiDocument(layout);
		const view = mount(WinLayoutView, { props: { document, width: 200, height: 400 }, attachTo: document.body });
		await nextTick();
		expect(view.get(".win-split").classes()).toContain("win-split--vertical");
		const panes = view.findAll(".win-split__pane");
		Box(panes[0]!.element, 200, 100);
		Box(panes[1]!.element, 200, 300);
		view.get("[role=separator]").element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 4, clientY: 100 }));
		window.dispatchEvent(new PointerEvent("pointermove", { clientX: 4, clientY: 250 }));
		window.dispatchEvent(new PointerEvent("pointerup"));
		await nextTick();
		expect(document.Controller<SplitController>("Stack").Weights[0]).toBeGreaterThan(1);
		view.unmount();
	});
});
