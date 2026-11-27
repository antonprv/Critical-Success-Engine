// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import type { CheckBoxController } from "../Source/Controls/CheckBoxController";
import type { LabelController } from "../Source/Controls/LabelController";
import type { SliderController } from "../Source/Controls/SliderController";
import type { TextBoxController } from "../Source/Controls/TextBoxController";
import { EActionType, ECompare, EGraphNodeKind, Interpolate, ParseGraph, VariableEvent, EVariableKind, type GraphNode, type UiGraph } from "../Source/Documents/Graph";
import { CreateNode, NewLayout, type UiLayout } from "../Source/Documents/Layout";
import { CSUiDocument } from "../Source/Documents/UiDocument";
import { UiScript, CSUiScriptRegistry } from "../Source/Documents/UiScript";
import { EWidgetType } from "../Source/Documents/Widgets";

/** A HUD: a score label, a warning label, a "god mode" check box, a volume slider, a name box. */
function Hud(graph: UiGraph): UiLayout {
	const layout = NewLayout("Hud");
	layout.Root.Children!.push(
		CreateNode(EWidgetType.Label, "Score", 0, 0),
		CreateNode(EWidgetType.Label, "Warning", 0, 30),
		CreateNode(EWidgetType.CheckBox, "God", 0, 60),
		CreateNode(EWidgetType.Slider, "Volume", 0, 90),
		CreateNode(EWidgetType.TextBox, "PlayerName", 0, 120),
	);
	layout.Graph = graph;
	return layout;
}

const When = (Id: string, Variable: string, compare = ECompare.Any, Value = ""): GraphNode =>
	({ Id, Kind: EGraphNodeKind.Event, Type: VariableEvent, X: 0, Y: 0, Params: { Variable, Compare: compare, Value } });
const Do = (Id: string, Type: EActionType, Params: Record<string, string | boolean>): GraphNode => ({ Id, Kind: EGraphNodeKind.Action, Type, X: 0, Y: 0, Params });
const Label = (document: CSUiDocument, name: string) => document.Controller<LabelController>(name).Label;

describe("graph variables: values of the document the graph can read, test and change", () => {
	it("start at their defaults; text params put a variable's value in place of {Name} (unknown names stay)", () => {
		const document = new CSUiDocument(Hud({
			Variables: [{ Name: "Score", Kind: EVariableKind.Number, Default: 0 }, { Name: "Player", Kind: EVariableKind.Text, Default: "Ann" }],
			Nodes: [When("e", "Score"), Do("a", EActionType.SetText, { Widget: "Score", Text: "{Player}: {Score} {Lives}" })],
			Links: [{ From: "e", To: "a" }],
		}));
		expect(document.Variables).toEqual({ Score: 0, Player: "Ann" });
		expect(Label(document, "Score")).toBe("Ann: 0 {Lives}"); // a variable event runs once at the start: the label shows the value at once
		document.SetVariable("Score", 12);
		expect(Label(document, "Score")).toBe("Ann: 12 {Lives}"); // reactive: at once, no frame to wait
		expect(Interpolate("{a}{b}", { a: 1 })).toBe("1{b}");
	});

	it("a variable event runs when its test holds: any change, ==, !=, >, <, >=, <=", () => {
		const tests = [ECompare.Any, ECompare.Equal, ECompare.NotEqual, ECompare.Greater, ECompare.Less, ECompare.GreaterOrEqual, ECompare.LessOrEqual];
		// each test counts its runs in a variable of its own
		const graph: UiGraph = { Variables: [{ Name: "Health", Kind: EVariableKind.Number, Default: 100 }], Nodes: [], Links: [] };
		tests.forEach((compare, i) => {
			graph.Variables!.push({ Name: `Runs${i}`, Kind: EVariableKind.Number, Default: 0 });
			graph.Nodes.push(When(`e${i}`, "Health", compare, "50"), Do(`a${i}`, EActionType.AddToVariable, { Variable: `Runs${i}`, Amount: "1" }));
			graph.Links.push({ From: `e${i}`, To: `a${i}` });
		});
		const document = new CSUiDocument(Hud(graph));
		const Ran = (): ECompare[] => {
			const ran = tests.filter((_, i) => document.Variables[`Runs${i}`] === 1);
			tests.forEach((_, i) => { document.Variables[`Runs${i}`] = 0; });
			return ran;
		};
		expect(Ran()).toEqual([ECompare.Any, ECompare.NotEqual, ECompare.Greater, ECompare.GreaterOrEqual]); // at the start: 100
		document.SetVariable("Health", 50);
		expect(Ran()).toEqual([ECompare.Any, ECompare.Equal, ECompare.GreaterOrEqual, ECompare.LessOrEqual]);
		document.SetVariable("Health", 20);
		expect(Ran()).toEqual([ECompare.Any, ECompare.NotEqual, ECompare.Less, ECompare.LessOrEqual]);
		document.SetVariable("Health", 20); // no change: nothing runs
		expect(Ran()).toEqual([]);
	});

	it("Set variable and Add to variable: values are read as the variable's kind; text and booleans compare as such", () => {
		const document = new CSUiDocument(Hud({
			Variables: [
				{ Name: "Score", Kind: EVariableKind.Number, Default: 1 },
				{ Name: "Best", Kind: EVariableKind.Number, Default: 0 },
				{ Name: "Mode", Kind: EVariableKind.Text, Default: "" },
				{ Name: "Paused", Kind: EVariableKind.Boolean, Default: false },
			],
			Nodes: [
				When("e1", "Score", ECompare.Greater, "{Best}"), Do("a1", EActionType.SetVariable, { Variable: "Best", Value: "{Score}" }),
				When("e2", "Mode", ECompare.Equal, "hard"), Do("a2", EActionType.SetText, { Widget: "Warning", Text: "Hard!" }),
				When("e3", "Paused", ECompare.Equal, "true"), Do("a3", EActionType.AddToVariable, { Variable: "Score", Amount: "-1" }),
			],
			Links: [{ From: "e1", To: "a1" }, { From: "e2", To: "a2" }, { From: "e3", To: "a3" }],
		}));
		expect(document.Variables["Best"]).toBe(1); // ran at the start: 1 > 0
		document.SetVariable("Score", 7);
		expect(document.Variables["Best"]).toBe(7);
		document.SetVariable("Score", "3"); // text into a number variable: read as a number
		expect([document.Variables["Score"], document.Variables["Best"]]).toEqual([3, 7]);
		document.SetVariable("Mode", "hard");
		expect(Label(document, "Warning")).toBe("Hard!");
		document.SetVariable("Paused", "true");
		expect([document.Variables["Paused"], document.Variables["Score"]]).toEqual([true, 2]);
		document.SetVariable("Paused", 0);
		expect(document.Variables["Paused"]).toBe(false);
		document.SetVariable("Score", "not a number");
		expect(document.Variables["Score"]).toBe(0);
		document.SetVariable("Free", "anything"); // not declared: kept as it is (text can still show it)
		expect(document.Variables["Free"]).toBe("anything");
	});

	it("a variable can follow a widget's value: a check box's checked, a slider's or a text box's value", () => {
		const document = new CSUiDocument(Hud({
			Variables: [
				{ Name: "GodMode", Kind: EVariableKind.Boolean, Default: false, Widget: "God" },
				{ Name: "Volume", Kind: EVariableKind.Number, Default: 0, Widget: "Volume" },
				{ Name: "Name", Kind: EVariableKind.Text, Default: "", Widget: "PlayerName" },
				{ Name: "Lost", Kind: EVariableKind.Text, Default: "x", Widget: "Gone" }, // no such widget: an ordinary variable
				{ Name: "LabelText", Kind: EVariableKind.Text, Default: "", Widget: "Score" }, // a widget without a value: its text
			],
			Nodes: [When("e", "GodMode", ECompare.Equal, "true"), Do("a", EActionType.SetText, { Widget: "Warning", Text: "God mode, {Name} at {Volume}" })],
			Links: [{ From: "e", To: "a" }],
		}));
		document.Controller<SliderController>("Volume").SetValue(30);
		document.Controller<TextBoxController>("PlayerName").SetValue("Bo");
		document.Controller<CheckBoxController>("God").Toggle();
		expect(Label(document, "Warning")).toBe("God mode, Bo at 30");
		expect(document.Variables["Lost"]).toBe("x");
		document.Controller<LabelController>("Score").Label = "hi";
		expect(document.Variables["LabelText"]).toBe("hi");
		document.Dispose();
		document.Controller<SliderController>("Volume").SetValue(60);
		expect(document.Variables["Volume"]).toBe(30); // disposed: stops following
	});

	it("initial values (the game's, set before the document showed) win over the defaults", () => {
		const document = new CSUiDocument(Hud({ Variables: [{ Name: "Score", Kind: EVariableKind.Number, Default: 0 }], Nodes: [], Links: [] }), { Variables: { Score: 40 } });
		expect(document.Variables["Score"]).toBe(40);
		expect(new CSUiDocument(NewLayout("Plain")).Variables).toEqual({});
	});

	it("scripts have the same: Variable, SetVariable, AddToVariable, OnVariable (now and on change), Format", () => {
		const log: unknown[] = [];
		class Script extends UiScript {
			public override OnConstruct(): void {
				this.OnVariable("Score", (value) => log.push(value));
				this.SetVariable("Score", 5);
				this.AddToVariable("Score", 2);
				log.push(this.Variable("Score"), this.Format("={Score}"));
			}
		}
		const layout = Hud({ Variables: [{ Name: "Score", Kind: EVariableKind.Number, Default: 1 }], Nodes: [], Links: [] });
		layout.Script = "Script";
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Script", Script) });
		expect(log).toEqual([1, 5, 7, 7, "=7"]);
		document.Dispose();
		document.SetVariable("Score", 9);
		expect(log).toHaveLength(5); // the script's watches end with it
	});
});

describe("graph variables: the edges", () => {
	it("an event on a variable nobody set waits for it; Add to an unset variable starts from 0; a bad amount adds nothing", () => {
		const document = new CSUiDocument(Hud({
			Nodes: [When("e", "Later"), Do("a", EActionType.AddToVariable, { Variable: "Count", Amount: "{Step}" })],
			Links: [{ From: "e", To: "a" }],
		}), { Variables: { Step: 2 } }); // an initial value of an undeclared variable is kept too
		expect(document.Variables).toEqual({ Step: 2 });
		document.SetVariable("Later", "now");
		expect(document.Variables["Count"]).toBe(2);
		document.SetVariable("Step", "x");
		document.SetVariable("Later", "again");
		expect(document.Variables["Count"]).toBe(2);
	});

	it("a variable follows a combo box's index; a widget with neither value nor text gives empty text", () => {
		const layout = Hud({
			Variables: [{ Name: "Choice", Kind: EVariableKind.Number, Default: -5, Widget: "Mode" }, { Name: "Bar", Kind: EVariableKind.Text, Default: "x", Widget: "Status" }],
			Nodes: [], Links: [],
		});
		layout.Root.Children!.push(CreateNode(EWidgetType.ComboBox, "Mode", 0, 150), CreateNode(EWidgetType.StatusBar, "Status", 0, 180));
		const document = new CSUiDocument(layout);
		expect(document.Variables).toEqual({ Choice: 0, Bar: "" });
	});

	it("a script declares variables (once: a declared one stays), reads text as a variable's kind and tests values", () => {
		const log: unknown[] = [];
		class Script extends UiScript {
			public override OnConstruct(): void {
				this.DeclareVariable("Volume", "number", 5, "Volume");
				this.DeclareVariable("Volume", "text", "loud"); // declared already: left alone
				this.DeclareVariable("Limit", "number", 50);
				log.push(this.Variable("Volume"), this.Read("Limit", "{Volume}0"), this.Read("Free", "{Limit}!"));
				log.push(this.Test(60, ">", this.Read("Limit", "{Limit}")), this.Test(1, "any", 2), this.Test("a", "==", "b"));
			}
		}
		const layout = Hud({ Nodes: [], Links: [] });
		layout.Script = "Script";
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Script", Script) });
		expect(log).toEqual([50, 500, "50!", true, true, false]); // the slider starts at 50: the variable follows it, not its default
		expect([document.KindOf("Volume"), document.KindOf("Free")]).toEqual([EVariableKind.Number, undefined]);
	});

	it("a script's OnVariable waits for a variable nobody set", () => {
		const log: unknown[] = [];
		class Script extends UiScript {
			public override OnConstruct(): void { this.OnVariable("Later", (value) => log.push(value)); }
		}
		const layout = NewLayout("Plain");
		layout.Script = "Script";
		const document = new CSUiDocument(layout, { Scripts: new CSUiScriptRegistry().Register("Script", Script) });
		expect(log).toEqual([]);
		document.SetVariable("Later", true);
		expect(log).toEqual([true]);
	});
});

describe("graph variables in files", () => {
	it("are read back, keeping the valid ones (a name, a kind, a default of that kind; a duplicate name is dropped)", () => {
		const graph = ParseGraph({
			Nodes: [{ Id: "e", Kind: "event", Type: VariableEvent, X: 0, Y: 0, Params: { Variable: "Score", Compare: ">", Value: "3" } }],
			Links: [],
			Variables: [
				{ Name: "Score", Kind: "number", Default: 2 },
				{ Name: "Score", Kind: "text", Default: "" },
				{ Name: "Name", Kind: "text", Default: "Ann", Widget: "PlayerName" },
				{ Name: "On", Kind: "boolean", Default: "yes" },
				{ Name: "Odd", Kind: "text", Default: { not: "a value" } },
				{ Name: "", Kind: "number", Default: 0 },
				{ Name: "Bad", Kind: "color", Default: 0 },
				"junk",
			],
		});
		expect(graph.Variables).toEqual([
			{ Name: "Score", Kind: EVariableKind.Number, Default: 2 },
			{ Name: "Name", Kind: EVariableKind.Text, Default: "Ann", Widget: "PlayerName" },
			{ Name: "On", Kind: EVariableKind.Boolean, Default: false },
			{ Name: "Odd", Kind: EVariableKind.Text, Default: "" },
		]);
		expect(graph.Nodes[0]!.Params).toEqual({ Variable: "Score", Compare: ">", Value: "3" });
		expect(ParseGraph({ Nodes: [], Links: [] }).Variables).toBeUndefined();
	});
});
