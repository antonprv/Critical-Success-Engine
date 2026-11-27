// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import type { ButtonController } from "../../Source/Controls/ButtonController";
import type { ComboBoxController } from "../../Source/Controls/ComboBoxController";
import type { RadioGroupController } from "../../Source/Controls/RadioGroupController";
import type { CheckBoxController } from "../../Source/Controls/CheckBoxController";
import type { StatusBarController } from "../../Source/Controls/StatusBarController";
import type { TextBoxController } from "../../Source/Controls/TextBoxController";
import type { WindowController } from "../../Source/Controls/WindowController";
import { DialogService } from "../../Source/Documents/Dialogs";
import { EActionType, Chain, ECheckCondition, ChoiceCondition, EGraphNodeKind, GroupMembers, GroupOutputs, ParseGraph, type UiGraph } from "../../Source/Documents/Graph";
import { CreateNode, NewLayout, ParseLayout, SerializeLayout, EWidgetType, type UiLayout } from "../../Source/Documents/Layout";
import { CSUiDocument } from "../../Source/Documents/UiDocument";

/** A main screen with a button that opens a settings window, a check box that disables a text box, and a status bar. */
function Screen(graph: UiGraph): UiLayout {
	const layout = NewLayout("Main screen");
	const settings = { ...CreateNode(EWidgetType.Window, "Settings", 300, 20), Props: { ...CreateNode(EWidgetType.Window, "x", 0, 0).Props, Title: "Settings", Visible: false } };
	layout.Root.Children!.push(
		{ ...CreateNode(EWidgetType.Button, "OpenSettings", 10, 10), Props: { ...CreateNode(EWidgetType.Button, "x", 0, 0).Props, Text: "Settings..." } },
		CreateNode(EWidgetType.CheckBox, "Offline", 10, 40),
		CreateNode(EWidgetType.TextBox, "Server", 10, 70),
		CreateNode(EWidgetType.StatusBar, "Status", 0, 470),
		settings,
	);
	layout.Graph = graph;
	return layout;
}

const Event = (Id: string, Widget: string, EventName: string, extra: Record<string, string> = {}) => ({ Id, Kind: EGraphNodeKind.Event, Type: EventName, X: 0, Y: 0, Params: { Widget, ...extra } });
const Action = (Id: string, Type: EActionType, Params: Record<string, string | boolean>) => ({ Id, Kind: EGraphNodeKind.Action, Type, X: 0, Y: 0, Params });

const Example: UiGraph = {
	Nodes: [
		Event("e1", "OpenSettings", "click"),
		Action("a1", EActionType.Show, { Widget: "Settings" }),
		Action("a2", EActionType.SetText, { Widget: "Status", Text: "Settings opened" }),
		Event("e2", "Offline", "change", { When: ECheckCondition.Checked }),
		Action("a3", EActionType.Disable, { Widget: "Server" }),
		Event("e3", "Offline", "change", { When: ECheckCondition.Unchecked }),
		Action("a4", EActionType.Enable, { Widget: "Server" }),
	],
	Links: [{ From: "e1", To: "a1" }, { From: "a1", To: "a2" }, { From: "e2", To: "a3" }, { From: "e3", To: "a4" }],
};

describe("node graphs run in the document", () => {
	it("a click opens a hidden window and writes the status bar (an action chain)", () => {
		const document = new CSUiDocument(Screen(Example));
		const settings = document.Controller<WindowController>("Settings");
		expect(settings.Visible).toBe(false); // the window's Visible prop
		document.Controller<ButtonController>("OpenSettings").PerformClick();
		expect(settings.Visible).toBe(true);
		expect(document.Controller<StatusBarController>("Status").Panels[0]!.Text).toBe("Settings opened");
	});

	it("checking the box disables the text box, unchecking enables it again", () => {
		const document = new CSUiDocument(Screen(Example));
		const offline = document.Controller<CheckBoxController>("Offline");
		const server = document.Controller<TextBoxController>("Server");
		offline.Toggle();
		expect(server.Enabled).toBe(false);
		offline.Toggle();
		expect(server.Enabled).toBe(true);
	});

	it("every action does what it says", async () => {
		const dialogs = new DialogService();
		const graph: UiGraph = {
			Nodes: [
				Event("e", "OpenSettings", "click"),
				Action("hide", EActionType.Hide, { Widget: "OpenSettings" }),
				Action("toggle", EActionType.ToggleVisible, { Widget: "Server" }),
				Action("follow", EActionType.EnabledFollowsCheck, { Widget: "Status", Check: "Offline", Invert: true }),
				Action("text1", EActionType.SetText, { Widget: "Server", Text: "localhost" }),
				Action("text2", EActionType.SetText, { Widget: "Settings", Text: "Options" }),
				Action("text3", EActionType.SetText, { Widget: "OpenSettings", Text: "Again" }),
				Action("focus", EActionType.Focus, { Widget: "Server" }),
				Action("box", EActionType.MessageBox, { Text: "Hello", Title: "Greeter" }),
				Action("close", EActionType.CloseForm, { Result: "OK" }),
			],
			Links: ["hide", "toggle", "follow", "text1", "text2", "text3", "focus", "box", "close"].map((to, i, all) => ({ From: i === 0 ? "e" : all[i - 1]!, To: to })),
		};
		const document = new CSUiDocument(Screen(graph), { Dialogs: dialogs });
		document.Controller<CheckBoxController>("Offline").Toggle(); // checked: the status bar (inverted) is disabled after the click
		document.Controller<ButtonController>("OpenSettings").PerformClick();
		expect(document.Controller<ButtonController>("OpenSettings").Visible).toBe(false);
		expect(document.Controller<TextBoxController>("Server").Visible).toBe(false);
		expect(document.Controller<StatusBarController>("Status").Enabled).toBe(false);
		expect(document.Controller<TextBoxController>("Server").Value).toBe("localhost");
		expect(document.Controller<WindowController>("Settings").Title).toBe("Options");
		expect(document.Controller<ButtonController>("OpenSettings").Label).toBe("Again");
		expect(document.Controller<TextBoxController>("Server").Focused).toBe(true);
		expect(dialogs.Open[0]!.MessageBox!.Text).toBe("Hello");
		expect(document.Result).toBe("OK");
	});

	it("links to missing nodes, loops and disposing are handled", () => {
		// An event on a widget that was deleted from the layout is skipped, not fatal.
		const graph: UiGraph = { Nodes: [Event("e", "OpenSettings", "click"), Action("a", EActionType.Show, { Widget: "Settings" }), Event("gone", "Deleted", "click")], Links: [{ From: "e", To: "a" }, { From: "a", To: "a" }, { From: "e", To: "ghost" }] };
		const document = new CSUiDocument(Screen(graph));
		const show = vi.spyOn(document.Controller<WindowController>("Settings"), "SetVisible");
		document.Controller<ButtonController>("OpenSettings").PerformClick();
		expect(show).toHaveBeenCalledTimes(1); // a loop runs each action once per event
		document.Dispose();
		document.Controller<ButtonController>("OpenSettings").PerformClick();
		expect(show).toHaveBeenCalledTimes(1);
		expect(new CSUiDocument(NewLayout("no graph")).Layout.Graph).toBeUndefined();
	});
});

describe("graphs in layout files", () => {
	it("are saved and loaded; nodes of unknown kinds or types, bad params and dangling links are dropped", () => {
		const layout = Screen(Example);
		expect(ParseLayout(SerializeLayout(layout))).toEqual(layout);
		const raw = { Nodes: [...Example.Nodes, { Id: "x", Kind: "teleport", Type: "x", X: 0, Y: 0, Params: {} }, { Id: "y", Kind: "action", Type: "explode", X: 0, Y: 0, Params: {} }, { Id: 3 }, { Id: "z", Kind: "event", Type: "click", X: "0", Y: 0, Params: {} }, { Id: "p", Kind: "event", Type: "click", X: 0, Y: 0, Params: { Widget: 5, Other: "keep" } }], Links: [...Example.Links, { From: "e1", To: "x" }, { From: 1, To: 2 }] };
		const graph = ParseGraph(raw);
		expect(graph.Nodes.map((n) => n.Id)).toEqual([...Example.Nodes.map((n) => n.Id), "p"]);
		expect(graph.Nodes.at(-1)!.Params).toEqual({ Other: "keep" });
		expect(graph.Links).toEqual(Example.Links);
		expect(ParseGraph("nope")).toEqual({ Nodes: [], Links: [] });
		expect(ParseGraph({ Nodes: 1, Links: 2 })).toEqual({ Nodes: [], Links: [] });
	});
});



describe("graph edges", () => {
	it("a message box action without a dialog service says what is missing; params that aren't an object read as none", () => {
		const graph: UiGraph = { Nodes: [Event("e", "OpenSettings", "click"), Action("m", EActionType.MessageBox, { Text: "x", Title: "" })], Links: [{ From: "e", To: "m" }] };
		const document = new CSUiDocument(Screen(graph));
		expect(() => document.Controller<ButtonController>("OpenSettings").PerformClick()).toThrow(/no dialog service/);
		expect(ParseGraph({ Nodes: [{ Id: "a", Kind: "event", Type: "click", X: 0, Y: 0, Params: "x" }], Links: [] }).Nodes[0]!.Params).toEqual({});
	});

	it("a group runs the nodes inside it and leaves through the output that was reached", () => {
		const graph: UiGraph = {
			Nodes: [
				Event("e", "OpenSettings", "click"),
				{ Id: "g", Kind: EGraphNodeKind.Group, Type: "group", X: 0, Y: 0, Params: { Members: "show,gate", Outputs: "Then,Else" } },
				Action("show", EActionType.Show, { Widget: "Settings" }),
				{ Id: "gate", Kind: EGraphNodeKind.Event, Type: "click", X: 0, Y: 0, Params: { Widget: "OpenSettings" } },
				{ Id: "then", Kind: EGraphNodeKind.Output, Type: "Then", X: 0, Y: 0, Params: { Group: "g" } },
				{ Id: "else", Kind: EGraphNodeKind.Output, Type: "Else", X: 0, Y: 0, Params: { Group: "g" } },
				Action("hide", EActionType.Hide, { Widget: "Settings" }),
				Action("later", EActionType.SetText, { Widget: "Status", Text: "later" }),
			],
			Links: [
				{ From: "e", To: "g" }, { From: "e", To: "later", Pin: "Then" },
				{ From: "show", To: "then" }, { From: "show", To: "missing" }, { From: "show", To: "then" }, { From: "show", To: "gate" },
				{ From: "gate", To: "else" },
				{ From: "g", To: "hide", Pin: "Then" }, { From: "g", To: "later", Pin: "Else" }, { From: "g", To: "hide" },
			],
		};
		expect(Chain(graph, "e").map((node) => node.Id)).toEqual(["show", "hide", "later"]);
		expect(Chain({ Nodes: [Event("e", "OpenSettings", "click"), { Id: "out", Kind: EGraphNodeKind.Output, Type: "Then", X: 0, Y: 0, Params: {} }], Links: [{ From: "e", To: "out" }] }, "e")).toEqual([]);
		expect(GroupOutputs({ Id: "g", Kind: EGraphNodeKind.Group, Type: "group", X: 0, Y: 0, Params: {} })).toEqual(["Then"]);
		expect(GroupOutputs({ Id: "g", Kind: EGraphNodeKind.Group, Type: "group", X: 0, Y: 0, Params: { Outputs: "Then, Else, " } })).toEqual(["Then", "Else"]);
		expect(GroupOutputs({ Id: "g", Kind: EGraphNodeKind.Group, Type: "group", X: 0, Y: 0, Params: { Outputs: " " } })).toEqual(["Then"]);
		expect(GroupMembers({ Id: "g", Kind: EGraphNodeKind.Group, Type: "group", X: 0, Y: 0, Params: {} })).toEqual([]);
		const saved = ParseGraph({ Nodes: graph.Nodes, Links: [{ From: "g", To: "hide", Pin: "Then" }, { From: "g", To: "hide", Pin: "" }], Variables: [] });
		expect(saved.Links).toEqual([{ From: "g", To: "hide", Pin: "Then" }, { From: "g", To: "hide" }]);
		expect(ParseGraph({ Nodes: [{ Id: "bad", Kind: "group", Type: "box", X: 0, Y: 0, Params: {} }] }).Nodes).toEqual([]);
	});
});

describe("conditions for the chosen option of combo boxes and radio buttons", () => {
	function Choices(graph: UiGraph): UiLayout {
		const layout = NewLayout("Choices");
		layout.Root.Children!.push(
			{ ...CreateNode(EWidgetType.ComboBox, "Mode", 10, 10), Props: { ...CreateNode(EWidgetType.ComboBox, "x", 0, 0).Props, Options: ["Easy", "Normal", "Hard"], Selected: 0 } },
			{ ...CreateNode(EWidgetType.RadioGroup, "Size", 10, 40), Props: { ...CreateNode(EWidgetType.RadioGroup, "x", 0, 0).Props, Options: ["S", "M", "L"], Selected: "S" } },
			CreateNode(EWidgetType.TextBox, "Out", 10, 100),
		);
		layout.Graph = graph;
		return layout;
	}
	const Branches = (widget: string): UiGraph => ({
		Nodes: [
			Event("e0", widget, "change", { When: ChoiceCondition(0) }), Action("a0", EActionType.SetText, { Widget: "Out", Text: "first" }),
			Event("e2", widget, "change", { When: ChoiceCondition(2) }), Action("a2", EActionType.SetText, { Widget: "Out", Text: "third" }),
			Event("any", widget, "change"), Action("an", EActionType.Focus, { Widget: "Out" }),
		],
		Links: [{ From: "e0", To: "a0" }, { From: "e2", To: "a2" }, { From: "any", To: "an" }],
	});

	it("a combo box runs the branch of the option that became active", () => {
		const document = new CSUiDocument(Choices(Branches("Mode")));
		const mode = document.Controller<ComboBoxController<string>>("Mode");
		const out = document.Controller<TextBoxController>("Out");
		mode.Choose(2);
		expect(out.Value).toBe("third");
		mode.Choose(1); // no branch for it
		expect(out.Value).toBe("third");
		mode.Choose(0);
		expect(out.Value).toBe("first");
	});

	it("radio buttons do the same, by the option's place in the list", () => {
		const document = new CSUiDocument(Choices(Branches("Size")));
		const size = document.Controller<RadioGroupController<string>>("Size");
		const out = document.Controller<TextBoxController>("Out");
		size.Select("L");
		expect(out.Value).toBe("third");
		size.Select("M");
		expect(out.Value).toBe("third");
		size.Select("S");
		expect(out.Value).toBe("first");
	});

	it("a condition on an option the widget no longer has never runs", () => {
		const graph: UiGraph = { Nodes: [Event("e", "Mode", "change", { When: ChoiceCondition(7) }), Action("a", EActionType.SetText, { Widget: "Out", Text: "x" })], Links: [{ From: "e", To: "a" }] };
		const document = new CSUiDocument(Choices(graph));
		document.Controller<ComboBoxController<string>>("Mode").Choose(1);
		expect(document.Controller<TextBoxController>("Out").Value).toBe("");
	});
});
