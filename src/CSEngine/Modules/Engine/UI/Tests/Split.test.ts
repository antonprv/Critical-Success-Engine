// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import WinWindow from "../Source/Components/WinWindow.vue";
import WinLayoutView from "../Source/Documents/WinLayoutView.vue";
import { CreateNode, NewLayout, EWidgetType } from "../Source/Documents/Layout";
import { EAnchorMode } from "../Source/Documents/Anchors";
import { CSUiDocument } from "../Source/Documents/UiDocument";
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
		const split = CreateNode(EWidgetType.Split, "Row", 0, 0);
		split.Props["Axis"] = "horizontal";
		split.Props["Weights"] = [1, 3];
		split.AnchorX = EAnchorMode.Stretch;
		split.AnchorY = EAnchorMode.Stretch;
		split.Right = 0;
		split.Bottom = 0;
		const left = CreateNode(EWidgetType.Label, "Left", 0, 0);
		const right = CreateNode(EWidgetType.Window, "Right", 0, 0);
		const box = CreateNode(EWidgetType.GroupBox, "Box", 0, 0);
		split.Children = [left, right, box];
		layout.Root.Children = [split];
		const document = new CSUiDocument(layout);
		const weights: unknown[] = [];
		document.Events.On("widget-event", (_name, event, args) => { if (event === "weights") weights.push(args[0]); });
		const view = mount(WinLayoutView, { props: { document, width: 400, height: 200 } });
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
		const split = CreateNode(EWidgetType.Split, "Empty", 0, 0);
		delete split.Children;
		layout.Root.Children = [split];
		const document = new CSUiDocument(layout);
		expect(document.Controller<SplitController>("Empty").Weights).toEqual([]);
		const view = mount(WinLayoutView, { props: { document, width: 100, height: 100 } });
		await nextTick();
		expect(view.find(".win-split__pane").exists()).toBe(false);
		view.unmount();
	});

	it("a vertical split follows the pointer's Y", async () => {
		const layout = NewLayout("Stack");
		const split = CreateNode(EWidgetType.Split, "Stack", 0, 0);
		split.Props["Axis"] = "vertical";
		const top = CreateNode(EWidgetType.Label, "Top", 0, 0);
		const bottom = CreateNode(EWidgetType.Label, "Bottom", 0, 0);
		split.Children = [top, bottom];
		layout.Root.Children = [split];
		const document = new CSUiDocument(layout);
		const view = mount(WinLayoutView, { props: { document, width: 200, height: 400 }, attachTo: globalThis.document.body });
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

	it("hides a child split that has no Children array", async () => {
		const layout = NewLayout("EmptyInner");
		const outer = CreateNode(EWidgetType.Split, "Outer", 0, 0);
		outer.Props["Axis"] = "horizontal";
		outer.Props["Weights"] = [1, 1];
		const inner = CreateNode(EWidgetType.Split, "Inner", 0, 0);
		delete inner.Children;
		const keep = CreateNode(EWidgetType.Label, "Keep", 0, 0);
		outer.Children = [inner, keep];
		layout.Root.Children = [outer];
		const document = new CSUiDocument(layout);
		const view = mount(WinLayoutView, { props: { document, width: 300, height: 120 } });
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(1);
		view.unmount();
	});

	it("drops a nested split when every panel inside it is hidden", async () => {
		const layout = NewLayout("Nested");
		const outer = CreateNode(EWidgetType.Split, "Outer", 0, 0);
		outer.Props["Axis"] = "horizontal";
		outer.Props["Weights"] = [1, 1];
		const inner = CreateNode(EWidgetType.Split, "Inner", 0, 0);
		inner.Props["Axis"] = "vertical";
		inner.Props["Weights"] = [1, 1];
		const winA = CreateNode(EWidgetType.Window, "WinA", 0, 0);
		const winB = CreateNode(EWidgetType.Window, "WinB", 0, 0);
		const keep = CreateNode(EWidgetType.Label, "Keep", 0, 0);
		delete inner.Children;
		inner.Children = [winA, winB];
		outer.Children = [inner, keep];
		layout.Root.Children = [outer];
		const document = new CSUiDocument(layout);
		const view = mount(WinLayoutView, { props: { document, width: 400, height: 200 }, attachTo: globalThis.document.body });
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(4);
		document.Controller<WindowController>("WinA").SetVisible(false);
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(3);
		document.Controller<WindowController>("WinB").SetVisible(false);
		await nextTick();
		expect(view.findAll(".win-split__pane")).toHaveLength(1);
		view.unmount();
	});

	it("MoveDock rearranges the tree and bumps Structure.Revision", () => {
		const layout = NewLayout("Dock");
		const row = CreateNode(EWidgetType.Split, "Row", 0, 0);
		row.Props["Axis"] = "horizontal";
		row.Props["Weights"] = [1, 1];
		const a = CreateNode(EWidgetType.Window, "DockA", 0, 0);
		const b = CreateNode(EWidgetType.Window, "DockB", 0, 0);
		row.Children = [a, b];
		layout.Root.Children = [row];
		const document = new CSUiDocument(layout);
		const revision = document.Structure.Revision;
		expect(document.MoveDock("DockA", "DockB", "right")).toBe(true);
		expect(document.Structure.Revision).toBe(revision + 1);
		expect(document.MoveDock("DockA", "DockA", "center")).toBe(false);
		const vertLayout = NewLayout("Vert");
		const vert = CreateNode(EWidgetType.Split, "Vert", 0, 0);
		vert.Props["Axis"] = "vertical";
		delete vert.Children;
		vertLayout.Root.Children = [vert];
		const vertical = new CSUiDocument(vertLayout);
		(vertical as unknown as { _widgets: Map<string, { Controller: unknown; }>; })._widgets.get("Vert")!.Controller = null;
		expect(vertical.Structure.Revision).toBe(0);
		vertical.Reindex();
		expect(vertical.Structure.Revision).toBe(1);
		const again = document as unknown as { BuildInternal(node: typeof layout.Root, parent: null): void; };
		again.BuildInternal(layout.Root, null);
	});

	it("reindexes split axes", () => {
		const layout = NewLayout("Axes");
		const horiz = CreateNode(EWidgetType.Split, "Horiz", 0, 0);
		horiz.Props["Axis"] = "horizontal";
		horiz.Children = [CreateNode(EWidgetType.Label, "Label", 0, 0)];
		const vert = CreateNode(EWidgetType.Split, "Vert", 0, 0);
		vert.Props["Axis"] = "vertical";
		vert.Children = [CreateNode(EWidgetType.Label, "Top", 0, 0)];
		layout.Root.Children = [horiz, vert];
		const document = new CSUiDocument(layout);
		document.Reindex();
		expect(document.Controller<SplitController>("Horiz").Axis).toBe("horizontal");
		expect(document.Controller<SplitController>("Vert").Axis).toBe("vertical");
	});

	it("docks a panel through the title bar and panel menu", async () => {
		const layout = NewLayout("Drag");
		const row = CreateNode(EWidgetType.Split, "Row", 0, 0);
		row.Props["Axis"] = "horizontal";
		row.Props["Weights"] = [1, 1];
		const a = CreateNode(EWidgetType.Window, "DockA", 0, 0);
		const b = CreateNode(EWidgetType.Window, "DockB", 0, 0);
		row.Children = [a, b];
		layout.Root.Children = [row];
		const ui = new CSUiDocument(layout);
		const paneA = globalThis.document.createElement("div");
		paneA.className = "win-split__pane";
		const paneB = globalThis.document.createElement("div");
		paneB.className = "win-split__pane";
		const target = globalThis.document.createElement("div");
		target.setAttribute("data-name", "DockB");
		paneB.append(target);
		globalThis.document.body.append(paneA, paneB);
		Box(paneA, 240, 240);
		Box(paneB, 260, 240);
		ui.Controller<WindowController>("DockA").MenuButton = true;
		const wrapper = mount(WinWindow, {
			props: {
				controller: ui.Controller<WindowController>("DockA"),
				document: ui,
				dockId: "DockA",
			},
			attachTo: paneA,
		});
		await nextTick();
		await wrapper.get('[aria-label="Panel menu"]').trigger("pointerdown");
		await wrapper.get('[aria-label="Panel menu"]').trigger("click");
		await wrapper.get(".win-window__menu").trigger("pointerdown");
		await wrapper.get(".win-window__size input").setValue("72");
		await wrapper.get("[data-preview=large]").trigger("click");
		expect(ui.Controller<WindowController>("DockA").Preview).toBe("large");
		expect(ui.Controller<WindowController>("DockA").Size).toBe(72);
		const revision = ui.Structure.Revision;
		const fromPoint = vi.fn<() => Element | null>(() => target);
		Object.defineProperty(globalThis.document, "elementFromPoint", { configurable: true, value: fromPoint });
		wrapper.get(".win-window__titlebar").element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }));
		window.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: 120 }));
		window.dispatchEvent(new PointerEvent("pointerup"));
		await nextTick();
		expect(ui.Structure.Revision).toBeGreaterThan(revision);

		const idle = ui.Structure.Revision;
		wrapper.get(".win-window__titlebar").element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }));
		fromPoint.mockReturnValue(null);
		window.dispatchEvent(new PointerEvent("pointermove", { clientX: 0, clientY: 0 }));
		window.dispatchEvent(new PointerEvent("pointerup"));
		await nextTick();
		expect(ui.Structure.Revision).toBe(idle);

		wrapper.get(".win-window__titlebar").element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10 }));
		expect(ui.Controller<WindowController>("DockA").Dragging).toBe(false);
		wrapper.unmount();
		globalThis.document.body.replaceChildren();
	});
});
