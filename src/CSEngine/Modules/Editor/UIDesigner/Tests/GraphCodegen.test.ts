// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import type { ButtonController } from "@cse/ui";
import type { CheckBoxController } from "@cse/ui";
import type { StatusBarController } from "@cse/ui";
import type { TextBoxController } from "@cse/ui";
import type { WindowController } from "@cse/ui";
import { DialogService } from "@cse/ui";
import { EActionType, ECheckCondition, ChoiceCondition, EGraphNodeKind, type UiGraph } from "@cse/ui";
import { GenerateGraphScript } from "../Source/GraphCodegen";
import { CreateNode, NewLayout, EWidgetType, type UiLayout } from "@cse/ui";
import { CSUiDocument } from "@cse/ui";
import { UiScript, CSUiScriptRegistry } from "@cse/ui";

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

describe("code generation", () => {
	it("turns the graph into a UiScript class that does the same, with readable names", () => {
		const code = GenerateGraphScript(Screen(Example));
		expect(code).toContain("export class MainScreenNodes extends UiScript {");
		expect(code).toContain('this.On("OpenSettings", "click", () => {');
		expect(code).toContain('this.Show("Settings");');
		expect(code).toContain('this.SetText("Status", "Settings opened");');
		expect(code).toContain('this.On("Offline", "change", (state) => {');
		expect(code).toContain("if (state === CheckState.Checked) {");
		expect(code).toContain('this.Disable("Server");');
		expect(code).toContain("if (state === CheckState.Unchecked) {");
		expect(code.indexOf('this.Show("Settings")')).toBeLessThan(code.indexOf('this.SetText("Status"'));
		expect(code).not.toMatch(/—/);
	});

	it("covers every action and escapes text", () => {
		const graph: UiGraph = {
			Nodes: [
				Event("e", "OpenSettings", "enter"),
				Action("1", EActionType.Hide, { Widget: "A" }), Action("2", EActionType.ToggleVisible, { Widget: "B" }),
				Action("3", EActionType.Enable, { Widget: "C" }), Action("4", EActionType.EnabledFollowsCheck, { Widget: "D", Check: "Offline", Invert: false }),
				Action("5", EActionType.EnabledFollowsCheck, { Widget: "E", Check: "Offline", Invert: true }),
				Action("6", EActionType.Focus, { Widget: "F" }), Action("7", EActionType.MessageBox, { Text: 'Say "hi"\\n', Title: "T" }),
				Action("8", EActionType.CloseForm, { Result: "Cancel" }), Action("9", EActionType.SetText, { Widget: "G", Text: "x" }),
				Action("10", EActionType.Notify, { Text: "Saved {Count}", Type: "positive" }), Action("11", EActionType.ShowLoading, { Text: "Wait" }),
				Action("12", EActionType.HideLoading, {}), Action("13", EActionType.ToggleFullscreen, {}),
				Action("14", EActionType.Navigate, { Document: "Settings" }), Action("15", EActionType.GoBack, {}), Action("16", EActionType.CopyToClipboard, { Text: "Id {Count}" }),
			],
			Links: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"].map((to, i, all) => ({ From: i === 0 ? "e" : all[i - 1]!, To: to })),
		};
		const layout = Screen(graph);
		layout.Name = "  ";
		const code = GenerateGraphScript(layout);
		expect(code).toContain("export class LayoutNodes extends UiScript {");
		for (const line of ['this.Hide("A");', 'this.ToggleVisible("B");', 'this.Enable("C");', 'this.EnabledFollowsCheck("D", "Offline", false);', 'this.EnabledFollowsCheck("E", "Offline", true);', 'this.Focus("F");', 'void this.MessageBox("Say \\"hi\\"\\\\n", "T");', 'this.Close(DialogResult.Cancel);', 'this.SetText("G", "x");', 'this.Notify(this.Format("Saved {Count}"), "positive");', 'this.ShowLoading("Wait");', "this.HideLoading();", "this.ToggleFullscreen();", 'this.Navigate("Settings");', "this.GoBack();", 'this.CopyToClipboard(this.Format("Id {Count}"));']) {
			expect(code, line).toContain(line);
		}
		expect(GenerateGraphScript(NewLayout("Empty"))).toContain("public override OnConstruct(): void {\n\t}");
	});
});

describe("the generated code does what the graph does", () => {
	/** Compiles the generated TypeScript and loads its class, with "@cse/ui" resolved to the toolkit. */
	async function Compile(code: string): Promise<new () => UiScript> {
		const ts = await import("typescript");
		const { CheckState } = await import("@cse/ui");
		const { DialogResults } = await import("@cse/ui");
		// const enums are not values in TypeScript: hand the generated code plain objects with the same members.
		const checkStates = { Checked: CheckState.Checked, Unchecked: CheckState.Unchecked };
		const dialogResults = Object.fromEntries(DialogResults.map((result) => [result, result]));
		const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
		const exports: Record<string, unknown> = {};
		const require = (id: string) => { expect(id).toBe("@cse/ui"); return { CheckState: checkStates, DialogResult: dialogResults, UiScript }; };
		new Function("exports", "require", js)(exports, require);
		return Object.values(exports)[0] as new () => UiScript;
	}

	it("the example: the button opens the window and writes the status, the check box disables the text box", async () => {
		const layout = Screen(Example);
		const Script = await Compile(GenerateGraphScript(layout));
		delete layout.Graph;
		layout.Script = "Generated";
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Generated", Script) });
		document.Controller<ButtonController>("OpenSettings").PerformClick();
		expect(document.Controller<WindowController>("Settings").Visible).toBe(true);
		expect(document.Controller<StatusBarController>("Status").Panels[0]!.Text).toBe("Settings opened");
		document.Controller<CheckBoxController>("Offline").Toggle();
		expect(document.Controller<TextBoxController>("Server").Enabled).toBe(false);
		document.Controller<CheckBoxController>("Offline").Toggle();
		expect(document.Controller<TextBoxController>("Server").Enabled).toBe(true);
	});

	it("every action, compiled, matches the graph runner", async () => {
		const graph: UiGraph = {
			Nodes: [
				Event("e", "OpenSettings", "click"),
				Action("1", EActionType.Hide, { Widget: "OpenSettings" }), Action("2", EActionType.ToggleVisible, { Widget: "Server" }),
				Action("3", EActionType.Show, { Widget: "Settings" }), Action("4", EActionType.Disable, { Widget: "Status" }),
				Action("5", EActionType.Enable, { Widget: "Status" }), Action("6", EActionType.EnabledFollowsCheck, { Widget: "Server", Check: "Offline", Invert: false }),
				Action("7", EActionType.SetText, { Widget: "Settings", Text: "Options" }), Action("8", EActionType.Focus, { Widget: "Status" }),
				Action("9", EActionType.MessageBox, { Text: "Hi", Title: "T" }), Action("10", EActionType.CloseForm, { Result: "Retry" }),
			],
			Links: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map((to, i, all) => ({ From: i === 0 ? "e" : all[i - 1]!, To: to })),
		};
		const State = (document: CSUiDocument, dialogs: DialogService) => [
			document.Controller<ButtonController>("OpenSettings").Visible, document.Controller<TextBoxController>("Server").Visible,
			document.Controller<WindowController>("Settings").Visible, document.Controller<StatusBarController>("Status").Enabled,
			document.Controller<TextBoxController>("Server").Enabled, document.Controller<WindowController>("Settings").Title,
			document.Controller<StatusBarController>("Status").Focused, dialogs.Open[0]?.MessageBox?.Text, document.Result,
		];
		const byGraph = new DialogService();
		const graphDocument = new CSUiDocument(Screen(graph), { Dialogs: byGraph });
		graphDocument.Controller<ButtonController>("OpenSettings").PerformClick();

		const layout = Screen(graph);
		const Script = await Compile(GenerateGraphScript(layout));
		delete layout.Graph;
		layout.Script = "Generated";
		const byCode = new DialogService();
		const codeDocument = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Generated", Script), Dialogs: byCode });
		codeDocument.Controller<ButtonController>("OpenSettings").PerformClick();

		expect(State(codeDocument, byCode)).toEqual(State(graphDocument, byGraph));
		expect(State(codeDocument, byCode)).toEqual([false, false, true, true, false, "Options", true, "Hi", "Retry"]);
	});

	it("variables: the script declares them, follows them with OnVariable and its tests, sets and adds to them, formats texts", async () => {
		const { Compare, VariableEvent, VariableKind } = await import("@cse/ui");
		const When = (Id: string, Variable: string, compare: string, Value: string) => ({ Id, Kind: EGraphNodeKind.Event, Type: VariableEvent, X: 0, Y: 0, Params: { Variable, Compare: compare, Value } });
		const graph: UiGraph = {
			Variables: [
				{ Name: "Score", Kind: VariableKind.Number, Default: 1 }, { Name: "Best", Kind: VariableKind.Number, Default: 0 },
				{ Name: "Mode", Kind: VariableKind.Text, Default: "" }, { Name: "Offline", Kind: VariableKind.Boolean, Default: false, Widget: "Offline" },
			],
			Nodes: [
				When("e1", "Score", Compare.Greater, "{Best}"), Action("a1", EActionType.SetVariable, { Variable: "Best", Value: "{Score}" }),
				Action("a2", EActionType.SetText, { Widget: "Status", Text: "Best: {Best}" }),
				When("e2", "Mode", Compare.Equal, "hard"), Action("a3", EActionType.AddToVariable, { Variable: "Score", Amount: "10" }),
				When("e3", "Offline", Compare.Equal, "true"), Action("a4", EActionType.SetVariable, { Variable: "Mode", Value: "hard" }),
				When("e4", "Score", Compare.Any, ""), Action("a5", EActionType.AddToVariable, { Variable: "Best", Amount: "{Score}" }),
				Event("e5", "OpenSettings", "click"), Action("a6", EActionType.SetVariable, { Variable: "Score", Value: "5" }),
			],
			Links: [
				{ From: "e1", To: "a1" }, { From: "a1", To: "a2" }, { From: "e2", To: "a3" }, { From: "e3", To: "a4" }, { From: "e4", To: "a5" }, { From: "e5", To: "a6" },
			],
		};
		const code = GenerateGraphScript(Screen(graph));
		expect(code).toContain('this.DeclareVariable("Score", "number", 1);');
		expect(code).toContain('this.DeclareVariable("Offline", "boolean", false, "Offline");');
		expect(code).toContain('this.OnVariable("Score", (value) => {');
		expect(code).toContain('if (this.Test(value, ">", this.Read("Score", "{Best}"))) {');
		expect(code).toContain('if (this.Test(value, "==", "hard")) {');
		expect(code).toContain('if (this.Test(value, "==", true)) {');
		expect(code).toContain('this.SetVariable("Best", "{Score}");');
		expect(code).toContain('this.SetVariable("Score", 5);');
		expect(code).toContain('this.AddToVariable("Score", 10);');
		expect(code).toContain('this.SetText("Status", this.Format("Best: {Best}"));');
		expect(code.indexOf("DeclareVariable")).toBeLessThan(code.indexOf("OnVariable"));

		const State = (document: CSUiDocument) => [{ ...document.Variables }, document.Controller<StatusBarController>("Status").Panels[0]!.Text];
		const Play = (document: CSUiDocument) => {
			const states = [State(document)];
			document.Controller<CheckBoxController>("Offline").Toggle();
			states.push(State(document));
			document.Controller<ButtonController>("OpenSettings").PerformClick();
			states.push(State(document));
			return states;
		};
		const byGraph = Play(new CSUiDocument(Screen(graph)));
		const layout = Screen(graph);
		const Script = await Compile(code);
		delete layout.Graph;
		layout.Script = "Generated";
		const byCode = Play(new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Generated", Script) }));
		expect(byCode).toEqual(byGraph);
		expect(byGraph[1]![0]).toMatchObject({ Offline: true, Mode: "hard" });
		// with the graph still in the layout, the script's declarations leave its variables alone
		const both = Screen(graph);
		both.Script = "Generated";
		const document = new CSUiDocument(both, { Scripts: new CSUiScriptRegistry().Register("Generated", Script), Variables: { Score: 3 } });
		expect(document.Variables["Score"]).toBe(3);
	});

	it("a variable event without a test, and variables with no graph to declare them", async () => {
		const { VariableEvent } = await import("@cse/ui");
		expect(GenerateGraphScript(Screen({ Nodes: [], Links: [] }))).not.toContain("DeclareVariable");
		// params missing (an older file): any change; an empty value; an amount that isn't a number adds 0
		const code = GenerateGraphScript(Screen({
			Nodes: [
				{ Id: "e", Kind: EGraphNodeKind.Event, Type: VariableEvent, X: 0, Y: 0, Params: { Variable: "Lives" } },
				Action("a1", EActionType.SetVariable, { Variable: "Lives" }), Action("a2", EActionType.AddToVariable, { Variable: "Lives" }),
				Action("a3", EActionType.AddToVariable, { Variable: "Lives", Amount: "lots" }),
			],
			Links: [{ From: "e", To: "a1" }, { From: "a1", To: "a2" }, { From: "a2", To: "a3" }],
		}));
		expect(code).toContain('this.OnVariable("Lives", () => {');
		expect(code).toContain('this.SetVariable("Lives", "");');
		expect(code).toContain('this.AddToVariable("Lives", 0);');
		const tested = GenerateGraphScript(Screen({ Nodes: [{ Id: "e", Kind: EGraphNodeKind.Event, Type: VariableEvent, X: 0, Y: 0, Params: { Variable: "Lives", Compare: "==" } }], Links: [] }));
		expect(tested).toContain('if (this.Test(value, "==", "")) {');
	});
});

describe("code generation of option conditions", () => {
	it("writes a test on the index for a combo box and on the option's name for radio buttons", () => {
		const layout = NewLayout("Choices");
		layout.Root.Children!.push(
			{ ...CreateNode(EWidgetType.ComboBox, "Mode", 0, 0), Props: { ...CreateNode(EWidgetType.ComboBox, "x", 0, 0).Props, Options: ["Easy", "Hard"] } },
			{ ...CreateNode(EWidgetType.RadioGroup, "Size", 0, 30), Props: { ...CreateNode(EWidgetType.RadioGroup, "x", 0, 0).Props, Options: ["Small", "Large"], Selected: "Small" } },
		);
		layout.Graph = {
			Nodes: [
				Event("e1", "Mode", "change", { When: ChoiceCondition(1) }), Action("a1", EActionType.Show, { Widget: "A" }),
				Event("e2", "Size", "change", { When: ChoiceCondition(0) }), Action("a2", EActionType.Hide, { Widget: "B" }),
			],
			Links: [{ From: "e1", To: "a1" }, { From: "e2", To: "a2" }],
		};
		const code = GenerateGraphScript(layout);
		expect(code).toContain('this.On("Mode", "change", (index) => {');
		expect(code).toContain("if (index === 1) {");
		expect(code).toContain('this.On("Size", "change", (value) => {');
		expect(code).toContain('if (value === "Small") {');
	});
});
