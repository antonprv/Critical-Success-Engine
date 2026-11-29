// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ECheckState, type CSCheckBoxController } from "../Controls/CheckBoxController";
import { CSComboBoxController } from "../Controls/ComboBoxController";
import { CSRadioGroupController } from "../Controls/RadioGroupController";
import { CSStatusBarController } from "../Controls/StatusBarController";
import { CSTextBoxController } from "../Controls/TextBoxController";
import { CSWindowController } from "../Controls/WindowController";
import type { CSControlBase } from "../Core/ControlBase";
import { watch } from "vue";
import { GetQuasarServices } from "../Quasar/QuasarServices";
import type { EDialogResult } from "./DialogResult";
import type { CSUiDocument } from "./UiDocument";

/** Node scripting: "when this happens, do that", stored in the layout and turned into a UiScript class on demand. */

export const enum EGraphNodeKind {
	Event = "event",
	Action = "action",
	/** A collapsed set of nodes. It has named outputs; each output continues on its own links. */
	Group = "group",
	/** Inside a group: reaching it fires that group's output of the same name. */
	Output = "output",
}

export const enum EActionType {
	Show = "show",
	Hide = "hide",
	ToggleVisible = "toggle-visible",
	Enable = "enable",
	Disable = "disable",
	/** The widget is enabled while a check box is checked (or, inverted, while it isn't). */
	EnabledFollowsCheck = "enabled-follows-check",
	SetText = "set-text",
	Focus = "focus",
	MessageBox = "message-box",
	CloseForm = "close-form",
	/** A variable gets a value (text, with {Name} put in, read as the variable's kind). */
	SetVariable = "set-variable",
	/** A number variable grows (or shrinks) by an amount. */
	AddToVariable = "add-to-variable",
	/** A notification (Quasar's Notify): text, and its type (positive, negative, warning, info, ongoing). */
	Notify = "notify",
	/** The page-wide loading screen (Quasar's Loading), with a message. */
	ShowLoading = "show-loading",
	HideLoading = "hide-loading",
	/** The page full screen, or back. */
	ToggleFullscreen = "toggle-fullscreen",
	/** Another screen of the app (a document by its manifest Id): this one goes, that one comes. */
	Navigate = "navigate",
	/** Back to the screen before. */
	GoBack = "go-back",
	/** Text to the clipboard. */
	CopyToClipboard = "copy-to-clipboard",
}

//#region variables

/** The event of a variable node: runs at the start and whenever the variable changes, when its test holds. */
export const VariableEvent = "variable";

export type FGraphValue = string | number | boolean;

export const enum EVariableKind {
	Number = "number",
	Text = "text",
	Boolean = "boolean",
}

export const VariableKinds: readonly EVariableKind[] = [EVariableKind.Number, EVariableKind.Text, EVariableKind.Boolean];

/**
 * A value of the document the graph reads, tests and changes. The game sets it (a component's parameter, through
 * GameUi.SetVariable), the graph or a script sets it, or it follows a widget's value (Widget).
 */
export interface FGraphVariable {
	Name: string;
	Kind: EVariableKind;
	Default: FGraphValue;
	/** The widget whose value the variable follows: a check box's checked, a text box's or slider's value, a label's text. */
	Widget?: string;
}

/** The test of a variable event, between the variable and its Value param. */
export const enum ECompare {
	Any = "any",
	Equal = "==",
	NotEqual = "!=",
	Greater = ">",
	Less = "<",
	GreaterOrEqual = ">=",
	LessOrEqual = "<=",
}

export const Compares: readonly ECompare[] = [ECompare.Any, ECompare.Equal, ECompare.NotEqual, ECompare.Greater, ECompare.Less, ECompare.GreaterOrEqual, ECompare.LessOrEqual];

/** A value read as a kind: "3" as 3 (not a number: 0), "true" / 1 as true. */
export function Coerce(kind: EVariableKind | undefined, value: FGraphValue): FGraphValue {
	switch (kind) {
		case EVariableKind.Number: {
			const number = Number(value);
			return Number.isFinite(number) ? number : 0;
		}
		case EVariableKind.Boolean: return value === true || value === "true" || value === 1;
		case EVariableKind.Text: return String(value);
		default: return value;
	}
}

/** Text with each {Name} of a known variable replaced by its value. */
export function Interpolate(text: string, variables: Readonly<Record<string, FGraphValue>>): string {
	return text.replace(/\{([A-Za-z_][\w]*)\}/g, (whole, name: string) => (name in variables ? String(variables[name]) : whole));
}

/** Whether a variable's value passes a test against another (both read as the variable's kind). */
export function Test(value: FGraphValue, compare: ECompare, other: FGraphValue): boolean {
	switch (compare) {
		case ECompare.Equal: return value === other;
		case ECompare.NotEqual: return value !== other;
		case ECompare.Greater: return value > other;
		case ECompare.Less: return value < other;
		case ECompare.GreaterOrEqual: return value >= other;
		case ECompare.LessOrEqual: return value <= other;
		default: return true;
	}
}

//#endregion

/** For change events of check boxes: run only when it became checked / unchecked. */
export const enum ECheckCondition {
	Always = "always",
	Checked = "checked",
	Unchecked = "unchecked",
}

/**
 * For change events of combo boxes and radio buttons: run only when this option became the active one. The condition is
 * stored as "option:<index>" (the index survives renaming the option); no condition (or "always") runs on any choice.
 */
export const ChoiceCondition = (index: number): string => `option:${index}`;

/** The option index a "When" param names, or null when it names none. */
export function ChoiceIndex(when: FGraphParam | undefined): number | null {
	const match = typeof when === "string" ? /^option:(\d+)$/.exec(when) : null;
	return match ? Number(match[1]) : null;
}

export type FGraphParam = string | boolean;

/** @deprecated Use FGraphNode. */
export type { FGraphNode as GraphNode };

/** @deprecated Use FGraphLink. */
export type { FGraphLink as GraphLink };

/** @deprecated Use FGraphVariable. */
export type { FGraphVariable as GraphVariable };

/** @deprecated Use FUiGraph. */
export type { FUiGraph as UiGraph };

/** @deprecated Use FGraphValue. */
export type { FGraphValue as GraphValue };

/** @deprecated Use FGraphParam. */
export type { FGraphParam as GraphParam };

/** @deprecated Use FActionInfo. */
export type { FActionInfo as ActionInfo };

export interface FGraphNode {
	Id: string;
	Kind: EGraphNodeKind;
	/** The event name (click, change...) or the ActionType. */
	Type: string;
	X: number;
	Y: number;
	/** Event: Widget, When. Action: its parameters (Widget, Text, Check, Invert, Result, Title). */
	Params: Record<string, FGraphParam>;
}

export interface FGraphLink {
	From: string;
	To: string;
	/** Which output of a group this link leaves. Absent on an ordinary link. */
	Pin?: string;
}

/** Ids stored on a group as "a,b,c". */
export function GroupMembers(node: FGraphNode): string[] {
	const raw = node.Params["Members"];
	return typeof raw === "string" && raw !== "" ? raw.split(",").map((id) => id.trim()).filter((id) => id !== "") : [];
}

/** Output names of a group. A group always has at least Then. */
export function GroupOutputs(node: FGraphNode): string[] {
	const raw = node.Params["Outputs"];
	const names = typeof raw === "string" ? raw.split(",").map((name) => name.trim()).filter((name) => name !== "") : [];
	return names.length > 0 ? names : ["Then"];
}

export interface FUiGraph {
	Nodes: FGraphNode[];
	Links: FGraphLink[];
	/** The document's variables (absent: none). */
	Variables?: FGraphVariable[];
}

export interface FActionInfo {
	Label: string;
	/** Parameter name and what it holds. */
	Params: { Key: string; Label: string; Kind: "widget" | "text" | "boolean" | "result" | "variable"; }[];
}

const WidgetParam = { Key: "Widget", Label: "Widget", Kind: "widget" } as const;

export const ActionInfos: Record<EActionType, FActionInfo> = {
	[EActionType.Show]: { Label: "Show", Params: [WidgetParam] },
	[EActionType.Hide]: { Label: "Hide", Params: [WidgetParam] },
	[EActionType.ToggleVisible]: { Label: "Show / hide", Params: [WidgetParam] },
	[EActionType.Enable]: { Label: "Enable", Params: [WidgetParam] },
	[EActionType.Disable]: { Label: "Disable", Params: [WidgetParam] },
	[EActionType.EnabledFollowsCheck]: { Label: "Enabled follows check box", Params: [WidgetParam, { Key: "Check", Label: "Check box", Kind: "widget" }, { Key: "Invert", Label: "Inverted", Kind: "boolean" }] },
	[EActionType.SetText]: { Label: "Set text", Params: [WidgetParam, { Key: "Text", Label: "Text", Kind: "text" }] },
	[EActionType.Focus]: { Label: "Focus", Params: [WidgetParam] },
	[EActionType.MessageBox]: { Label: "Message box", Params: [{ Key: "Text", Label: "Text", Kind: "text" }, { Key: "Title", Label: "Title", Kind: "text" }] },
	[EActionType.CloseForm]: { Label: "Close document", Params: [{ Key: "Result", Label: "Result", Kind: "result" }] },
	[EActionType.SetVariable]: { Label: "Set variable", Params: [{ Key: "Variable", Label: "Variable", Kind: "variable" }, { Key: "Value", Label: "Value", Kind: "text" }] },
	[EActionType.AddToVariable]: { Label: "Add to variable", Params: [{ Key: "Variable", Label: "Variable", Kind: "variable" }, { Key: "Amount", Label: "Amount", Kind: "text" }] },
	[EActionType.Notify]: { Label: "Notify", Params: [{ Key: "Text", Label: "Text", Kind: "text" }, { Key: "Type", Label: "Type (positive, negative, warning, info)", Kind: "text" }] },
	[EActionType.ShowLoading]: { Label: "Show loading screen", Params: [{ Key: "Text", Label: "Message", Kind: "text" }] },
	[EActionType.HideLoading]: { Label: "Hide loading screen", Params: [] },
	[EActionType.ToggleFullscreen]: { Label: "Full screen on / off", Params: [] },
	[EActionType.Navigate]: { Label: "Go to screen", Params: [{ Key: "Document", Label: "Document (manifest Id)", Kind: "text" }] },
	[EActionType.GoBack]: { Label: "Go back", Params: [] },
	[EActionType.CopyToClipboard]: { Label: "Copy to clipboard", Params: [{ Key: "Text", Label: "Text", Kind: "text" }] },
};

export const ActionTypes = Object.keys(ActionInfos) as EActionType[];

//#region actions: shared by the graph runner and UiScript's helpers, so both behave the same

type CSGraphControl = CSControlBase<Record<string, unknown[]>>;

export const Actions = {
	Show: (document: CSUiDocument, widget: string): void => document.Controller<CSGraphControl>(widget).SetVisible(true),
	Hide: (document: CSUiDocument, widget: string): void => document.Controller<CSGraphControl>(widget).SetVisible(false),
	ToggleVisible: (document: CSUiDocument, widget: string): void => {
		const control = document.Controller<CSGraphControl>(widget);
		control.SetVisible(!control.Visible);
	},
	Enable: (document: CSUiDocument, widget: string): void => document.Controller<CSGraphControl>(widget).SetEnabled(true),
	Disable: (document: CSUiDocument, widget: string): void => document.Controller<CSGraphControl>(widget).SetEnabled(false),
	EnabledFollowsCheck: (document: CSUiDocument, widget: string, check: string, invert: boolean): void =>
		document.Controller<CSGraphControl>(widget).SetEnabled(document.Controller<CSCheckBoxController>(check).Checked !== invert),
	/** The text a widget shows: a text box's value, a window's title, a status bar's first panel, any other label. */
	SetText: (document: CSUiDocument, widget: string, text: string): void => {
		const control = document.Controller<object>(widget);
		if (control instanceof CSTextBoxController) control.SetValue(text);
		else if (control instanceof CSStatusBarController) control.SetText(0, text);
		else if (control instanceof CSWindowController) control.Title = text;
		else (control as { Label: string; }).Label = text;
	},
	Focus: (document: CSUiDocument, widget: string): void => document.Controller<CSGraphControl>(widget).Focus(),
	MessageBox: (document: CSUiDocument, text: string, title: string): void => {
		if (!document.Dialogs) throw new Error("This UI has no dialog service: create its CSUiDocument with { Dialogs }");
		void document.Dialogs.MessageBox(text, title);
	},
	CloseForm: (document: CSUiDocument, result: EDialogResult): void => { document.Close(result); },
	/** A notification; a type Quasar knows colours it (positive, negative, warning, info, ongoing). */
	Notify: (text: string, type = ""): void => { void GetQuasarServices().Notify(type ? { message: text, type } : text); },
	ShowLoading: (text = ""): void => { void GetQuasarServices().ShowLoading(text ? { message: text } : {}); },
	HideLoading: (): void => { void GetQuasarServices().HideLoading(); },
	ToggleFullscreen: (): void => { void GetQuasarServices().ToggleFullscreen(); },
	Navigate: (document: CSUiDocument, id: string): void => {
		if (!document.Navigator) throw new Error("This UI has no screens to go to: show it with a UiManager");
		void document.Navigator.Navigate(id);
	},
	GoBack: (document: CSUiDocument): void => {
		if (!document.Navigator) throw new Error("This UI has no screens to go back to: show it with a UiManager");
		void document.Navigator.Back();
	},
	/** Text to the clipboard (Quasar's copyToClipboard: the browser's API, else the old way). */
	CopyToClipboard: (text: string): void => { void import("quasar/src/utils/copy-to-clipboard/copy-to-clipboard.js").then(({ default: copy }) => (copy as (text: string) => Promise<void>)(text)).catch(() => undefined); },
	/** Text has {Name} put in first; the value is read as the variable's kind. */
	SetVariable: (document: CSUiDocument, name: string, value: FGraphValue): void =>
		document.SetVariable(name, typeof value === "string" ? Interpolate(value, document.Variables) : value),
	AddToVariable: (document: CSUiDocument, name: string, amount: FGraphValue): void => {
		const by = Number(typeof amount === "string" ? Interpolate(amount, document.Variables) : amount);
		document.SetVariable(name, Number(document.Variables[name] ?? 0) + (Number.isFinite(by) ? by : 0));
	},
};

function Execute(document: CSUiDocument, node: FGraphNode): void {
	const p = node.Params;
	// Text params show variables: "Score: {Score}".
	const text = (key: string): string => Interpolate(p[key] as string, document.Variables);
	switch (node.Type as EActionType) {
		case EActionType.Show: Actions.Show(document, text("Widget")); break;
		case EActionType.Hide: Actions.Hide(document, text("Widget")); break;
		case EActionType.ToggleVisible: Actions.ToggleVisible(document, text("Widget")); break;
		case EActionType.Enable: Actions.Enable(document, text("Widget")); break;
		case EActionType.Disable: Actions.Disable(document, text("Widget")); break;
		case EActionType.EnabledFollowsCheck: Actions.EnabledFollowsCheck(document, text("Widget"), text("Check"), p["Invert"] === true); break;
		case EActionType.SetText: Actions.SetText(document, text("Widget"), text("Text")); break;
		case EActionType.Focus: Actions.Focus(document, text("Widget")); break;
		case EActionType.MessageBox: Actions.MessageBox(document, text("Text"), text("Title")); break;
		case EActionType.CloseForm: Actions.CloseForm(document, text("Result") as EDialogResult); break;
		case EActionType.SetVariable: Actions.SetVariable(document, p["Variable"] as string, p["Value"] as string); break;
		case EActionType.AddToVariable: Actions.AddToVariable(document, p["Variable"] as string, p["Amount"] as string); break;
		case EActionType.Notify: Actions.Notify(text("Text"), text("Type")); break;
		case EActionType.ShowLoading: Actions.ShowLoading(text("Text")); break;
		case EActionType.HideLoading: Actions.HideLoading(); break;
		case EActionType.ToggleFullscreen: Actions.ToggleFullscreen(); break;
		case EActionType.Navigate: Actions.Navigate(document, text("Document")); break;
		case EActionType.GoBack: Actions.GoBack(document); break;
		case EActionType.CopyToClipboard: Actions.CopyToClipboard(text("Text")); break;
	}
}

//#endregion

/** The actions an event (or action) leads to, in link order, each once (what runs, and what code generation writes). */
export function Chain(graph: FUiGraph, from: string, visited = new Set<string>([from]), pin?: string): FGraphNode[] {
	const out: FGraphNode[] = [];
	for (const link of graph.Links) {
		if (link.From !== from || (pin === undefined ? link.Pin !== undefined : link.Pin !== pin) || visited.has(link.To)) continue;
		const node = graph.Nodes.find((n) => n.Id === link.To);
		if (!node) continue;
		visited.add(node.Id);
		if (node.Kind === EGraphNodeKind.Group) {
			out.push(...GroupChain(graph, node, visited));
			continue;
		}
		if (node.Kind === EGraphNodeKind.Output) continue;
		out.push(node, ...Chain(graph, node.Id, visited));
	}
	return out;
}

/** Walks a group's own nodes. An output node continues outside, on the links that leave that pin. */
function GroupChain(graph: FUiGraph, group: FGraphNode, visited: Set<string>): FGraphNode[] {
	const members = new Set(GroupMembers(group));
	const targeted = new Set(graph.Links.filter((link) => members.has(link.From) && members.has(link.To)).map((link) => link.To));
	const out: FGraphNode[] = [];
	for (const entry of graph.Nodes) {
		if (!members.has(entry.Id) || targeted.has(entry.Id) || visited.has(entry.Id)) continue;
		out.push(...WalkMember(graph, group, entry, visited));
	}
	return out;
}

function WalkMember(graph: FUiGraph, group: FGraphNode, node: FGraphNode, visited: Set<string>): FGraphNode[] {
	visited.add(node.Id);
	if (node.Kind === EGraphNodeKind.Output) return Chain(graph, group.Id, visited, node.Type);
	const out: FGraphNode[] = node.Kind === EGraphNodeKind.Action ? [node] : [];
	for (const link of graph.Links) {
		if (link.From !== node.Id || visited.has(link.To)) continue;
		const next = graph.Nodes.find((n) => n.Id === link.To);
		if (!next) continue;
		out.push(...WalkMember(graph, group, next, visited));
	}
	return out;
}

function Passes(node: FGraphNode, args: unknown[], controller: unknown): boolean {
	if (node.Type === "dialog-result") {
		const want = node.Params["When"];
		return want === undefined || want === "" || want === "any" || want === args[0];
	}

	const option = node.Type === "change" ? ChoiceIndex(node.Params["When"]) : null;
	if (option !== null) {
		// A combo box reports the new index; radio buttons the new value, which is looked up among their options.
		if (controller instanceof CSComboBoxController) return args[0] === option;
		if (controller instanceof CSRadioGroupController) return controller.Options.findIndex((o) => o.Value === args[0]) === option;
		return false;
	}
	if (node.Params["When"] === ECheckCondition.Checked) return args[0] === ECheckState.Checked;
	if (node.Params["When"] === ECheckCondition.Unchecked) return args[0] === ECheckState.Unchecked;
	return true;
}

/** Runs a layout's graph in its document: each event node subscribes, its action chain executes in order. */
export class CSGraphRunner {
	private readonly _subscriptions: (() => void)[] = [];

	public constructor(document: CSUiDocument, graph: FUiGraph) {
		for (const node of graph.Nodes) {
			if (node.Kind === EGraphNodeKind.Event && node.Type === VariableEvent) {
				this.WatchVariableInternal(document, graph, node);
				continue;
			}
			const widget = node.Params["Widget"] as string;
			if (node.Kind !== EGraphNodeKind.Event || !document.Find(widget)?.Controller) continue;
			const actions = Chain(graph, node.Id);
			const controller = document.Find(widget)?.Controller;
			this._subscriptions.push(document.On(widget, node.Type, (...args) => {
				if (Passes(node, args, controller)) for (const action of actions) Execute(document, action);
			}));
		}
	}

	/** Runs the chain now and on every change of the variable, when the test holds (Vue, synchronously: no frame to wait). */
	private WatchVariableInternal(document: CSUiDocument, graph: FUiGraph, node: FGraphNode): void {
		const name = node.Params["Variable"] as string;
		const compare = (node.Params["Compare"] as ECompare | undefined) ?? ECompare.Any;
		const kind = graph.Variables?.find((variable) => variable.Name === name)?.Kind;
		const actions = Chain(graph, node.Id);
		this._subscriptions.push(watch(() => document.Variables[name], (value) => {
			if (value === undefined) return;
			const other = Coerce(kind, Interpolate(String(node.Params["Value"] ?? ""), document.Variables));
			if (Test(value, compare, other)) for (const action of actions) Execute(document, action);
		}, { immediate: true, flush: "sync" }));
	}

	public Dispose(): void {
		for (const off of this._subscriptions.splice(0)) off();
	}
}

//#region files

const IsObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const Kinds: string[] = [EGraphNodeKind.Event, EGraphNodeKind.Action, EGraphNodeKind.Group, EGraphNodeKind.Output];

function ReadNode(raw: unknown): FGraphNode | null {
	if (!IsObject(raw) || typeof raw["Id"] !== "string" || !Kinds.includes(raw["Kind"] as string) || typeof raw["Type"] !== "string") return null;
	if (raw["Kind"] === EGraphNodeKind.Action && !ActionTypes.includes(raw["Type"] as EActionType)) return null;
	if (raw["Kind"] === EGraphNodeKind.Group && raw["Type"] !== "group") return null;
	if (typeof raw["X"] !== "number" || typeof raw["Y"] !== "number") return null;
	const params: Record<string, FGraphParam> = {};
	for (const [key, value] of Object.entries(IsObject(raw["Params"]) ? raw["Params"] : {})) {
		if (typeof value === "string" || typeof value === "boolean") params[key] = value;
	}
	return { Id: raw["Id"], Kind: raw["Kind"] as EGraphNodeKind, Type: raw["Type"], X: raw["X"], Y: raw["Y"], Params: params };
}

function ReadVariables(raw: unknown[]): FGraphVariable[] {
	const out: FGraphVariable[] = [];
	for (const item of raw) {
		if (!IsObject(item) || typeof item["Name"] !== "string" || item["Name"] === "" || !VariableKinds.includes(item["Kind"] as EVariableKind)) continue;
		if (out.some((variable) => variable.Name === item["Name"])) continue;
		const kind = item["Kind"] as EVariableKind;
		const value = item["Default"];
		const variable: FGraphVariable = { Name: item["Name"], Kind: kind, Default: Coerce(kind, typeof value === "number" || typeof value === "string" || typeof value === "boolean" ? value : "") };
		if (typeof item["Widget"] === "string") variable.Widget = item["Widget"];
		out.push(variable);
	}
	return out;
}

/** Reads a graph from a layout file, keeping what is valid: unknown nodes, bad params and dangling links are dropped. */
export function ParseGraph(raw: unknown): FUiGraph {
	const record = IsObject(raw) ? raw : {};
	const nodes = (Array.isArray(record["Nodes"]) ? record["Nodes"] : []).map(ReadNode).filter((n): n is FGraphNode => n !== null);
	const ids = new Set(nodes.map((n) => n.Id));
	const links = (Array.isArray(record["Links"]) ? record["Links"] : []).filter((l): l is Record<string, unknown> =>
		IsObject(l) && typeof l["From"] === "string" && typeof l["To"] === "string" && ids.has(l["From"]) && ids.has(l["To"]));
	const graph: FUiGraph = {
		Nodes: nodes,
		Links: links.map((l) => {
			const link: FGraphLink = { From: l["From"] as string, To: l["To"] as string };
			if (typeof l["Pin"] === "string" && l["Pin"] !== "") link.Pin = l["Pin"];
			return link;
		}),
	};
	if (Array.isArray(record["Variables"])) graph.Variables = ReadVariables(record["Variables"]);
	return graph;
}

//#endregion

export { CSGraphRunner as GraphRunner };

/** @deprecated Use EGraphNodeKind. */
export { EGraphNodeKind as GraphNodeKind };

/** @deprecated Use EActionType. */
export { EActionType as ActionType };

/** @deprecated Use EVariableKind. */
export { EVariableKind as VariableKind };

/** @deprecated Use ECompare. */
export { ECompare as Compare };

/** @deprecated Use ECheckCondition. */
export { ECheckCondition as CheckCondition };
