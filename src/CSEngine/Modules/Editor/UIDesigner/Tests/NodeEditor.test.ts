// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UseControl } from "@cse/ui";
import { DesignerController } from "../Source/DesignerController";
import { EActionType, EGraphNodeKind } from "@cse/ui";
import { NewLayout, SerializeLayout, EWidgetType } from "@cse/ui";
import { BuiltInWidgets } from "@cse/ui";
import WinDesigner from "../Source/WinDesigner.vue";
import WinNodeEditor from "../Source/WinNodeEditor.vue";

afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });

function Mount(designer = UseControl(new DesignerController())) {
	const wrapper = mount(WinNodeEditor, { props: { designer, widgets: BuiltInWidgets }, attachTo: document.body });
	return { wrapper, designer };
}

async function pointer(target: Element | Window, type: string, init: MouseEventInit = {}): Promise<void> {
	target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }));
	await nextTick();
}

const nodes = (wrapper: VueWrapper) => wrapper.findAll(".win-nodes__node");

describe("WinNodeEditor: variables", () => {
	const field = (wrapper: VueWrapper, node: number, key: string) => nodes(wrapper)[node]!.get(`[data-param="${key}"]`);
	const row = (wrapper: VueWrapper, index: number) => wrapper.findAll(".win-nodes__variable")[index]!;

	it("the variables panel adds, renames, retypes, sets the default and the followed widget, and deletes", async () => {
		const { wrapper, designer } = Mount();
		designer.Add(EWidgetType.Slider);
		designer.Add(EWidgetType.Image, { Parent: "Root" }); // no behaviour: can't be followed
		await wrapper.get('[data-add="variable"]').trigger("click");
		await wrapper.get('[data-add="variable"]').trigger("click");
		expect(wrapper.findAll(".win-nodes__variable")).toHaveLength(2);
		await row(wrapper, 0).get('[data-variable="Name"]').setValue("Score");
		await row(wrapper, 0).get('[data-variable="Name"]').trigger("change");
		await row(wrapper, 1).get('[data-variable="Name"]').setValue("Score"); // taken: refused, the field shows the name again
		await row(wrapper, 1).get('[data-variable="Name"]').trigger("change");
		expect((row(wrapper, 1).get('[data-variable="Name"]').element as HTMLInputElement).value).toBe("Variable2");
		await row(wrapper, 1).get('[data-variable="Kind"]').setValue("text");
		await row(wrapper, 1).get('[data-variable="Default"]').setValue("hi");
		await row(wrapper, 0).get('[data-variable="Default"]').setValue("7");
		expect(row(wrapper, 0).get('[data-variable="Widget"]').findAll("option").map((o) => o.text())).toEqual(["(none)", "Slider1"]);
		await row(wrapper, 0).get('[data-variable="Widget"]').setValue("Slider1");
		await row(wrapper, 1).get('[data-variable="Kind"]').setValue("boolean");
		await row(wrapper, 1).get('[data-variable="Default"]').setValue(true);
		expect(designer.Layout.Graph!.Variables).toEqual([
			{ Name: "Score", Kind: "number", Default: 7, Widget: "Slider1" }, { Name: "Variable2", Kind: "boolean", Default: true },
		]);
		await row(wrapper, 1).get('[data-variable="Delete"]').trigger("click");
		expect(designer.Layout.Graph!.Variables!.map((v) => v.Name)).toEqual(["Score"]);
	});

	it("+ When variable adds a variable event; its fields pick the variable, the test and the value; actions pick variables", async () => {
		const { wrapper, designer } = Mount();
		await wrapper.get('[data-add="variable-event"]').trigger("click");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Kind: EGraphNodeKind.Event, Type: "variable", Params: { Variable: "", Compare: "any", Value: "" } });
		designer.AddGraphVariable();
		designer.AddGraphVariable();
		await wrapper.get('[data-add="variable-event"]').trigger("click");
		await wrapper.get('[data-add="action"]').setValue(EActionType.SetVariable);
		await wrapper.get('[data-add="action"]').setValue(EActionType.AddToVariable);
		expect(designer.Layout.Graph!.Nodes.slice(1).map((n) => n.Params)).toEqual([
			{ Variable: "Variable1", Compare: "any", Value: "" }, { Variable: "Variable1", Value: "" }, { Variable: "Variable1", Amount: "" },
		]);
		expect(nodes(wrapper)[1]!.get(".win-nodes__title").text()).toBe("When Variable1 changes");
		expect(nodes(wrapper)[1]!.find('[data-param="Value"]').attributes("disabled")).toBeDefined(); // any change: nothing to compare with
		await field(wrapper, 1, "Variable").setValue("Variable2");
		await field(wrapper, 1, "Compare").setValue(">=");
		await field(wrapper, 1, "Value").setValue("10");
		await field(wrapper, 2, "Variable").setValue("Variable2");
		expect(designer.Layout.Graph!.Nodes[1]!.Params).toEqual({ Variable: "Variable2", Compare: ">=", Value: "10" });
		expect(designer.Layout.Graph!.Nodes[2]!.Params["Variable"]).toBe("Variable2");
		expect(field(wrapper, 1, "Compare").findAll("option").map((o) => o.text())).toEqual(["changes", "==", "!=", ">", "<", ">=", "<="]);
		expect(nodes(wrapper)[1]!.get(".win-nodes__title").text()).toBe("When Variable2 >= 10");
		designer.AddGraphNode(EGraphNodeKind.Event, "variable", 0, 0, { Variable: "Variable1" }); // no test stored: any change
		await nextTick();
		expect(nodes(wrapper).at(-1)!.get(".win-nodes__title").text()).toBe("When Variable1 changes");
	});
});

describe("WinNodeEditor", () => {
	it("selects a marquee, toggles nodes, and deletes the selection as one undo step", async () => {
		const { wrapper, designer } = Mount();
		try {
			const first = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.Show, 40, 40, { Widget: "" });
			const second = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.Hide, 100, 90, { Widget: "" });
			const outside = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.GoBack, 500, 500, {});
			await nextTick();
			for (const node of [first, second, outside]) {
				Object.defineProperties(wrapper.get(`[data-node="${node.Id}"]`).element, {
					offsetLeft: { value: node.X }, offsetTop: { value: node.Y },
					offsetWidth: { value: 40 }, offsetHeight: { value: 40 },
				});
			}
			const canvas = wrapper.get(".win-nodes__canvas");
			const selected = () => canvas.findAll(".win-nodes__node--selected").map(node => node.attributes("data-node"));
			await canvas.trigger("keydown", { key: "Delete" });
			expect(designer.Layout.Graph!.Nodes).toHaveLength(3);
			await pointer(canvas.element, "pointerdown", { clientX: 200, clientY: 200 });
			await pointer(window, "pointermove", { clientX: 20, clientY: 20 });
			expect(canvas.find(".win-nodes__marquee").exists()).toBe(true);
			expect(selected()).toEqual([first.Id, second.Id]);
			await pointer(window, "pointerup");
			expect(canvas.find(".win-nodes__marquee").exists()).toBe(false);
			const header = canvas.get(`[data-node="${first.Id}"] .win-nodes__header`);
			await pointer(header.element, "pointerdown", { shiftKey: true });
			expect(selected()).toEqual([second.Id]);
			await pointer(canvas.element, "pointerdown", { clientX: 20, clientY: 20, shiftKey: true });
			await pointer(window, "pointermove", { clientX: 85, clientY: 85 });
			await pointer(window, "pointerup");
			expect(selected()).toEqual([first.Id, second.Id]);
			await pointer(header.element, "pointerdown", { shiftKey: true });
			expect(selected()).toEqual([second.Id]);
			await pointer(header.element, "pointerdown", { shiftKey: true });
			await pointer(header.element, "pointerdown");
			await pointer(window, "pointermove", { clientX: 1 });
			await pointer(window, "pointerup");
			expect(first.X).toBe(40);
			expect(selected()).toEqual([first.Id, second.Id]);
			await header.trigger("dblclick");
			expect(canvas.find('[data-group="back"]').exists()).toBe(false);
			await canvas.get("[data-param]").trigger("keydown", { key: "Delete" });
			expect(designer.Layout.Graph!.Nodes).toHaveLength(3);
			await canvas.trigger("keydown", { key: "Delete" });
			expect(designer.Layout.Graph!.Nodes.map(node => node.Id)).toEqual([outside.Id]);
			designer.Undo();
			expect(designer.Layout.Graph!.Nodes.map(node => node.Id)).toEqual([first.Id, second.Id, outside.Id]);
		} finally {
			wrapper.unmount();
		}
	});

	it("creates the widget event at a valid drop and ignores an unknown widget", async () => {
		const { wrapper, designer } = Mount();
		try {
			const widget = designer.Add(EWidgetType.Button);
			await nextTick();
			const canvas = wrapper.get(".win-nodes__canvas").element;
			const send = (type: string, name: string) => {
				const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 48, clientY: 64 });
				Object.defineProperty(event, "dataTransfer", { value: {
					types: ["application/x-cse-ui-widget"],
					getData: (format: string) => format === "application/x-cse-ui-widget" ? name : "",
				} });
				canvas.dispatchEvent(event);
				return event.defaultPrevented;
			};
			expect(send("dragover", widget.Name)).toBe(true);
			expect(send("drop", "Missing")).toBe(false);
			expect(designer.Layout.Graph?.Nodes ?? []).toEqual([]);
			expect(send("drop", widget.Name)).toBe(true);
			await nextTick();
			expect(designer.Layout.Graph!.Nodes).toMatchObject([
				{ Kind: EGraphNodeKind.Event, Type: "click", X: 48, Y: 64, Params: { Widget: widget.Name } },
			]);
			expect(document.activeElement).toBe(canvas);
		} finally {
			wrapper.unmount();
		}
	});

	it("+ Event adds an event for the selected widget (else the first one with behaviour); + Action adds the chosen action", async () => {
		const { wrapper, designer } = Mount();
		designer.Add(EWidgetType.Image);
		designer.Add(EWidgetType.CheckBox, { Parent: "Root" });
		designer.Add(EWidgetType.Button, { Parent: "Root" });
		designer.Select("Image1"); // an image has no behaviour: falls back to the first widget that has some
		await wrapper.get('[data-add="event"]').trigger("click");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Kind: EGraphNodeKind.Event, Type: "change", Params: { Widget: "CheckBox1" } });
		designer.Select("Button1");
		await wrapper.get('[data-add="event"]').trigger("click");
		expect(designer.Layout.Graph!.Nodes[1]).toMatchObject({ Type: "click", Params: { Widget: "Button1" } });
		await wrapper.get('[data-add="action"]').setValue(EActionType.EnabledFollowsCheck);
		expect(designer.Layout.Graph!.Nodes[2]).toMatchObject({ Kind: EGraphNodeKind.Action, Type: EActionType.EnabledFollowsCheck, Params: { Widget: "CheckBox1", Check: "CheckBox1", Invert: false } });
		expect((wrapper.get('[data-add="action"]').element as HTMLSelectElement).value).toBe("");
		await wrapper.get('[data-add="action"]').setValue(EActionType.CloseForm);
		await wrapper.get('[data-add="action"]').setValue(EActionType.MessageBox);
		expect(designer.Layout.Graph!.Nodes.slice(3).map((n) => n.Params)).toEqual([{ Result: "OK" }, { Text: "", Title: "" }]);
		expect(nodes(wrapper)).toHaveLength(5);
		expect(nodes(wrapper)[0]!.get(".win-nodes__title").text()).toBe("When CheckBox1 change");
		expect(nodes(wrapper)[2]!.get(".win-nodes__title").text()).toBe("Enabled follows check box");
	});

	it("with no widget that has behaviour, an event starts empty", async () => {
		const { wrapper, designer } = Mount();
		await wrapper.get('[data-add="event"]').trigger("click");
		await wrapper.get('[data-add="action"]').setValue(EActionType.Show);
		expect(designer.Layout.Graph!.Nodes.map((n) => [n.Type, n.Params])).toEqual([["click", { Widget: "" }], [EActionType.Show, { Widget: "" }]]);
	});

	it("a combo box's change node can wait for one option; an option that was removed is still shown, marked", async () => {
		const { wrapper, designer } = Mount();
		const combo = designer.Add(EWidgetType.ComboBox).Name;
		const e = designer.AddGraphNode(EGraphNodeKind.Event, "change", 0, 0, { Widget: combo });
		await nextTick();
		const when = () => nodes(wrapper)[0]!.get('[data-param="When"]');
		expect(when().findAll("option").map((o) => o.text())).toEqual(["any option", "1. Item 1", "2. Item 2"]);
		await when().setValue("option:1");
		expect(e.Params["When"]).toBe("option:1");
		designer.SetProp(combo, "Options", ["Only"]);
		await nextTick();
		expect(when().findAll("option").map((o) => o.text())).toEqual(["any option", "1. Only", "2. (removed)"]);
		designer.SetGraphParam(e.Id, "When", undefined);
		await nextTick();
		expect(when().findAll("option").map((o) => o.text())).toEqual(["any option", "1. Only"]);
	});

	it("node fields edit the params: widget, event, check condition, text, inverted, result", async () => {
		const { wrapper, designer } = Mount();
		designer.Add(EWidgetType.CheckBox);
		designer.Add(EWidgetType.TextBox, { Parent: "Root" });
		const e = designer.AddGraphNode(EGraphNodeKind.Event, "change", 0, 0, { Widget: "CheckBox1" });
		designer.AddGraphNode(EGraphNodeKind.Action, EActionType.EnabledFollowsCheck, 300, 0, { Widget: "CheckBox1", Check: "CheckBox1", Invert: false });
		designer.AddGraphNode(EGraphNodeKind.Action, EActionType.SetText, 300, 100, { Widget: "TextBox1", Text: "" });
		designer.AddGraphNode(EGraphNodeKind.Action, EActionType.CloseForm, 300, 200, { Result: "OK" });
		await nextTick();
		const field = (node: number, key: string) => nodes(wrapper)[node]!.get(`[data-param="${key}"]`);
		expect(field(0, "Widget").findAll("option").map((o) => o.text())).toEqual(["CheckBox1", "TextBox1"]);
		expect(field(0, "Event").findAll("option").map((o) => o.text())).toEqual(["change", "enter", "leave"]);
		await field(0, "When").setValue("checked");
		expect(e.Params["When"]).toBe("checked");
		await field(0, "Widget").setValue("TextBox1");
		expect(nodes(wrapper)[0]!.find('[data-param="When"]').exists()).toBe(false); // a condition only for check boxes
		await field(0, "Event").setValue("enter");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Type: "enter", Params: { Widget: "TextBox1" } });
		// Another check box keeps the condition; a widget without the event switches the event to one it has.
		designer.Add(EWidgetType.CheckBox, { Parent: "Root" });
		designer.Add(EWidgetType.Button, { Parent: "Root" });
		await nextTick();
		await field(0, "Widget").setValue("CheckBox2");
		await field(0, "Event").setValue("change");
		await field(0, "When").setValue("unchecked");
		await field(0, "Widget").setValue("CheckBox1");
		expect(e.Params["When"]).toBe("unchecked");
		await field(0, "Widget").setValue("Button1");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Type: "click", Params: { Widget: "Button1" } });
		expect(designer.Layout.Graph!.Nodes[0]!.Params).not.toHaveProperty("When");
		await field(1, "Invert").setValue(true);
		await field(1, "Check").setValue("CheckBox1");
		await field(2, "Text").setValue("Hello");
		await field(3, "Result").setValue("Cancel");
		expect(designer.Layout.Graph!.Nodes.slice(1).map((n) => n.Params)).toEqual([
			{ Widget: "CheckBox1", Check: "CheckBox1", Invert: true }, { Widget: "TextBox1", Text: "Hello" }, { Result: "Cancel" },
		]);
		expect(field(3, "Result").findAll("option").map((o) => o.text())).not.toContain("None");
	});

	it("dragging from an output to an input links the nodes; a drop elsewhere doesn't; the link's button unlinks", async () => {
		const { wrapper, designer } = Mount();
		const e = designer.AddGraphNode(EGraphNodeKind.Event, "click", 0, 0, { Widget: "" });
		const a = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.Show, 320, 40, { Widget: "" });
		await nextTick();
		const canvas = wrapper.get(".win-nodes__canvas").element as HTMLElement;
		canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600, x: 0, y: 0, toJSON: () => ({}) });
		await pointer(nodes(wrapper)[0]!.get(".win-nodes__port--out").element, "pointerdown", { clientX: 220, clientY: 14 });
		await pointer(window, "pointermove", { clientX: 300, clientY: 50 });
		expect(wrapper.find(".win-nodes__pending").exists()).toBe(true);
		await pointer(canvas, "pointerup", { clientX: 600, clientY: 400 });
		expect(designer.Layout.Graph!.Links).toEqual([]);
		expect(wrapper.find(".win-nodes__pending").exists()).toBe(false);

		await pointer(nodes(wrapper)[0]!.get(".win-nodes__port--out").element, "pointerdown", { clientX: 220, clientY: 14 });
		await pointer(nodes(wrapper)[1]!.get(".win-nodes__port--in").element, "pointerup", { clientX: 320, clientY: 54 });
		expect(designer.Layout.Graph!.Links).toEqual([{ From: e.Id, To: a.Id }]);
		expect(wrapper.get(".win-nodes__links path").attributes("d")).toBe("M 220 14 C 280 14, 260 54, 320 54");
		await pointer(nodes(wrapper)[1]!.get(".win-nodes__port--in").element, "pointerup"); // no drag in progress: nothing
		await wrapper.get(".win-nodes__unlink").trigger("click");
		expect(designer.Layout.Graph!.Links).toEqual([]);
		await pointer(nodes(wrapper)[0]!.get(".win-nodes__port--out").element, "pointerdown", { button: 2 });
		expect(wrapper.find(".win-nodes__pending").exists()).toBe(false);
	});

	it("nodes are dragged by their header (one undo step) and deleted with their button", async () => {
		const { wrapper, designer } = Mount();
		designer.AddGraphNode(EGraphNodeKind.Event, "click", 16, 16, { Widget: "" });
		await nextTick();
		const header = nodes(wrapper)[0]!.get(".win-nodes__header").element;
		await pointer(header, "pointerdown", { clientX: 100, clientY: 100 });
		await pointer(window, "pointermove", { clientX: 140, clientY: 124 });
		await nextTick();
		await pointer(window, "pointermove", { clientX: 160, clientY: 140 });
		await pointer(window, "pointerup");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ X: 80, Y: 56 });
		designer.Undo();
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ X: 16, Y: 16 });
		await pointer(nodes(wrapper)[0]!.get(".win-nodes__header").element, "pointerdown", { button: 2 });
		await pointer(nodes(wrapper)[0]!.get(".win-nodes__delete").element, "pointerdown"); // the delete button doesn't start a drag
		await pointer(window, "pointermove", { clientX: 999, clientY: 999 });
		await pointer(window, "pointerup");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ X: 16, Y: 16 });
		await nodes(wrapper)[0]!.get(".win-nodes__delete").trigger("click");
		expect(designer.Layout.Graph!.Nodes).toEqual([]);
	});

	it("right click searches for a node, and selected nodes collapse into a group with outputs", async () => {
		const { wrapper, designer } = Mount();
		designer.Add(EWidgetType.Button);
		const canvas = wrapper.get(".win-nodes__canvas").element as HTMLElement;
		canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600, x: 0, y: 0, toJSON: () => ({}) });
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 48 }));
		await nextTick();
		expect(wrapper.find('[data-field="NodeSearch"]').exists()).toBe(true);
		expect(wrapper.findAll("[data-node-choice]").some((button) => button.text() === "Group selected")).toBe(false);
		await wrapper.get('[data-field="NodeSearch"]').setValue("show /");
		const choice = wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Show / hide")!;
		await choice.trigger("click");
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Type: EActionType.ToggleVisible, X: 40, Y: 48 });
		expect(wrapper.find(".win-nodes__menu").exists()).toBe(false);

		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 80 }));
		await nextTick();
		await wrapper.get('[data-field="NodeSearch"]').trigger("keydown.esc");
		expect(wrapper.find(".win-nodes__menu").exists()).toBe(false);
		nodes(wrapper)[0]!.get(".win-nodes__header").element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		await nextTick();
		expect(wrapper.get(".win-nodes__menu").text()).toContain("Delete");
		await wrapper.get(".win-nodes__canvas").trigger("keydown", { key: "Escape" });
		expect(wrapper.find(".win-nodes__menu").exists()).toBe(false);

		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 80 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Group")!.trigger("click");
		const group = designer.Layout.Graph!.Nodes.find((node) => node.Kind === EGraphNodeKind.Group)!;
		expect(wrapper.find(`[data-node="${group.Id}"] [data-pin="Then"]`).exists()).toBe(true);
		await wrapper.get(`[data-node="${group.Id}"] [data-group="output"]`).trigger("click");
		expect(wrapper.find(`[data-node="${group.Id}"] [data-pin="Out 2"]`).exists()).toBe(true);
		await wrapper.get(`[data-node="${group.Id}"] .win-nodes__header`).trigger("dblclick");
		expect(wrapper.find('[data-group="back"]').exists()).toBe(true);
		expect(wrapper.find(".win-nodes__node--output").exists()).toBe(true);
		await wrapper.get('[data-group="back"]').trigger("click");
		expect(wrapper.find(".win-nodes__node--output").exists()).toBe(false);

		const first = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.Show, 8, 8, { Widget: "Button1" });
		const second = designer.AddGraphNode(EGraphNodeKind.Action, EActionType.Hide, 8, 48, { Widget: "Button1" });
		designer.Connect(first.Id, second.Id);
		await nextTick();
		await pointer(wrapper.get(`[data-node="${first.Id}"] .win-nodes__header`).element, "pointerdown", { shiftKey: true });
		await pointer(window, "pointerup");
		await pointer(wrapper.get(`[data-node="${second.Id}"] .win-nodes__header`).element, "pointerdown", { shiftKey: true });
		await pointer(window, "pointerup");
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 16, clientY: 16 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Group selected")!.trigger("click");
		expect(wrapper.find(`[data-node="${first.Id}"]`).exists()).toBe(false);
		expect(designer.Layout.Graph!.Nodes.some((node) => node.Kind === EGraphNodeKind.Group && String(node.Params["Members"]).includes(first.Id))).toBe(true);

		designer.Select("Button1");
		designer.Add(EWidgetType.CheckBox);
		designer.AddGraphVariable();
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 64, clientY: 64 }));
		await nextTick();
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 64, clientY: 64 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Event")!.trigger("click");
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 96, clientY: 64 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "When variable")!.trigger("click");
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 96, clientY: 96 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Enabled follows check box")!.trigger("click");
		const placed = designer.Layout.Graph!.Nodes.at(-1)!;
		expect(placed.Params["Check"]).toBe("CheckBox1");
		expect(placed.Params["Variable"]).toBeUndefined();

		const shownGroup = designer.Layout.Graph!.Nodes.find((node) => node.Kind === EGraphNodeKind.Group && wrapper.find(`[data-node="${node.Id}"]`).exists())!;
		await wrapper.get(`[data-node="${shownGroup.Id}"] [data-param="Title"]`).setValue("");
		await wrapper.get(`[data-node="${shownGroup.Id}"] [data-group="open"]`).trigger("click");
		expect(wrapper.find('[data-group="back"]').exists()).toBe(true);
		designer.DeleteGraphNode(shownGroup.Id);
		await nextTick();
		await wrapper.get('[data-group="back"]').trigger("click");

		const pinGroup = designer.Layout.Graph!.Nodes.find((node) => node.Kind === EGraphNodeKind.Group)!;
		await pointer(wrapper.get(`[data-node="${pinGroup.Id}"] [data-pin]`).element, "pointerdown", { clientX: 10, clientY: 10 });
		await pointer(window, "pointerup");
		nodes(wrapper)[0]!.get(".win-nodes__header").element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	});

	it("a search on an empty canvas still adds an action", async () => {
		const { wrapper, designer } = Mount();
		const canvas = wrapper.get(".win-nodes__canvas").element as HTMLElement;
		canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) });
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }));
		await nextTick();
		wrapper.get(".win-nodes__menu").element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Go back")!.trigger("click");
		expect(designer.Layout.Graph!.Nodes[0]!.Type).toBe(EActionType.GoBack);
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 24, clientY: 24 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "Event")!.trigger("click");
		canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 32, clientY: 32 }));
		await nextTick();
		await wrapper.findAll("[data-node-choice]").find((button) => button.text() === "When variable")!.trigger("click");
		expect(designer.Layout.Graph!.Nodes.map((node) => node.Type)).toEqual([EActionType.GoBack, "click", "variable"]);
	});
});

describe("node scripting in the designer", () => {
	it("the Nodes tab shows the editor and the code it generates, live", async () => {
		const wrapper = mount(WinDesigner, { attachTo: document.body });
		const designer = (wrapper.vm as unknown as { designer: DesignerController; }).designer;
		designer.Add(EWidgetType.Button);
		expect(wrapper.find(".win-nodes").exists()).toBe(false);
		await wrapper.get('[data-view="nodes"]').trigger("click");
		expect(wrapper.find(".win-nodes").exists()).toBe(true);
		expect(wrapper.get(".win-designer__canvas").isVisible()).toBe(false); // kept (hidden), so anchors can still measure it
		expect(wrapper.find(".win-designer__code").exists()).toBe(false);
		const generatedCode = wrapper.findAll("button").find((button) => button.text() === "Generated code")!;
		await generatedCode.trigger("click");
		const item = wrapper.findAll(".win-designer__tree-item").find(entry => entry.text() === "Button1");
		expect(item?.attributes("draggable")).toBe("true");
		const payload = new Map<string, string>();
		const drag = new Event("dragstart", { bubbles: true });
		Object.defineProperty(drag, "dataTransfer", { value: { setData: payload.set.bind(payload) } });
		item!.element.dispatchEvent(drag);
		expect(payload.get("application/x-cse-ui-widget")).toBe("Button1");
		const drop = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 48, clientY: 64 });
		Object.defineProperty(drop, "dataTransfer", { value: { getData: payload.get.bind(payload) } });
		wrapper.get(".win-nodes__canvas").element.dispatchEvent(drop);
		await nextTick();
		expect(designer.Layout.Graph!.Nodes).toHaveLength(1);
		await wrapper.get('[data-add="event"]').trigger("click");
		expect(designer.Layout.Graph!.Nodes).toHaveLength(2);
		expect(wrapper.get(".win-designer__code").text()).toContain('this.On("Button1", "click", () => {');
		await wrapper.get('[data-view="canvas"]').trigger("click");
		expect(wrapper.get(".win-designer__canvas").isVisible()).toBe(true);
		expect(wrapper.find(".win-nodes").exists()).toBe(false);
		await wrapper.get('[data-view="nodes"]').trigger("click");
		expect(wrapper.get(".win-designer__code").text()).toContain('this.On("Button1", "click", () => {');
		await wrapper.findAll("button").find((button) => button.text() === "Generated code")!.trigger("click");
		expect(wrapper.find(".win-designer__code").exists()).toBe(false);
	});

	it("Save downloads the layout and, when it has a graph, the generated code", async () => {
		const created: Blob[] = [];
		const names: string[] = [];
		vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => { created.push(blob); return "blob:x"; }, revokeObjectURL: vi.fn() }));
		vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
		const layout = NewLayout("Main screen");
		const wrapper = mount(WinDesigner, { props: { layout }, attachTo: document.body });
		const designer = (wrapper.vm as unknown as { designer: DesignerController; }).designer;
		const save = async () => {
			await wrapper.findAll(".win-designer .win-menubar__item")[0]!.trigger("click");
			await wrapper.findAll(".win-menu__item").find((i) => i.text().includes("Save"))!.trigger("click");
		};
		await save();
		expect(names).toEqual(["Main screen.ui.json"]);
		designer.AddGraphNode(EGraphNodeKind.Event, "click", 0, 0, { Widget: "" });
		await save();
		expect(names.slice(1)).toEqual(["Main screen.ui.json", "MainScreenNodes.ts"]);
		expect(await created[2]!.text()).toContain("export class MainScreenNodes extends UiScript");
		expect(await created[1]!.text()).toBe(SerializeLayout(designer.Layout));
	});
});
