// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { EventHub } from "@cse/ui";
import { EmptySkin, PartInfo, type PartStyle, type Skin, type SkinPart, type SkinState } from "@cse/ui";
import type { KeyModifiers } from "@cse/ui";
import { AnchorMode, Reanchor } from "@cse/ui";
import { Coerce, GraphNodeKind, GroupMembers, VariableKind, type GraphLink, type GraphNode, type GraphParam, type GraphValue, type GraphVariable, type UiGraph } from "@cse/ui";

/** The params of graph nodes that name a widget. */
const WidgetParams = ["Widget", "Check"];
import { CreateNode, NewLayout, ParseHotkey, ParseLayout, SerializeLayout, type LayoutNode, type PropValue, type UiLayout } from "@cse/ui";
import { BuiltInWidgets, IsJson, IsValidProp, type WidgetRegistry } from "@cse/ui";
export const enum DesignerMode {
	Design = "design",
	Preview = "preview",
	/** The layout runs as it would in the game: scripts, dialogs and widget logic, without the design overlay. */
	Simulate = "simulate",
}

export type DragHandle = "move" | "right" | "bottom" | "corner";

/** One axis of a drag: `move` shifts the widget, `grow` moves its far edge. Offsets are relative to the anchor. */
function DragAxis(mode: AnchorMode | undefined, offset: number, size: number, far: number | undefined, move: number, grow: number): { offset: number; size: number; far?: number; } {
	switch (mode) {
		case AnchorMode.End: return { offset: offset - move - grow, size: size + grow };
		case AnchorMode.Center: return { offset: offset + move + grow / 2, size: size + grow };
		case AnchorMode.Stretch: return { offset: offset + move, size, far: (far ?? 0) - move - grow };
		default: return { offset: offset + move, size: size + grow };
	}
}

export interface HierarchyEntry {
	Node: LayoutNode;
	Depth: number;
	Parent: LayoutNode | null;
}

export interface AddOptions {
	/** Container to add into; ignored when it isn't one. */
	Parent?: string;
	X?: number;
	Y?: number;
}

export type DesignerEvents = {
	change: [];
	"selection-change": [name: string | null];
	"mode-change": [mode: DesignerMode];
};

const MaxUndo = 100;
const NudgeDirections: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;


/** The UI designer's document and every editing operation on it. No DOM: the Vue editor only draws this and forwards input. */
export class DesignerController {
	public readonly Events = new EventHub<DesignerEvents>();
	public Grid = 8;
	public Snap = true;

	private _layout!: UiLayout;
	private _selected: string | null = null;
	private _mode = DesignerMode.Design;
	private _dirty = false;
	private _undo: string[] = [];
	private _redo: string[] = [];
	private _gesture = false;
	private _editPending = false;

	/** `widgets`: the widget types this designer offers and understands (built-ins plus your own). */
	public constructor(layout?: UiLayout, public readonly Widgets: WidgetRegistry = BuiltInWidgets) {
		this.Load(layout ?? NewLayout("Untitled"));
	}

	public get Layout(): UiLayout { return this._layout; }
	public get SelectedName(): string | null { return this._selected; }
	public get Selected(): LayoutNode | null { return this._selected === null ? null : this.Find(this._selected)!; }
	public get Mode(): DesignerMode { return this._mode; }
	/** Changed since the last New, Load, Import or Export. */
	public get Dirty(): boolean { return this._dirty; }
	public get CanUndo(): boolean { return this._undo.length > 0; }
	public get CanRedo(): boolean { return this._redo.length > 0; }

	/** Every widget, depth first: what the hierarchy panel shows. */
	public get Hierarchy(): HierarchyEntry[] {
		const out: HierarchyEntry[] = [];
		const walk = (node: LayoutNode, depth: number, parent: LayoutNode | null): void => {
			out.push({ Node: node, Depth: depth, Parent: parent });
			for (const child of node.Children ?? []) walk(child, depth + 1, node);
		};
		walk(this._layout.Root, 0, null);
		return out;
	}

	public Find(name: string): LayoutNode | undefined {
		return this.Hierarchy.find((entry) => entry.Node.Name === name)?.Node;
	}

	public ParentOf(name: string): LayoutNode | null {
		return this.Hierarchy.find((entry) => entry.Node.Name === name)?.Parent ?? null;
	}

	//#region files

	public New(name = "Untitled"): void {
		this.Load(NewLayout(name));
	}

	/** Starts editing a copy of the layout, with no selection and no history. */
	public Load(layout: UiLayout): void {
		this._layout = JSON.parse(SerializeLayout(layout)) as UiLayout;
		this._undo = [];
		this._redo = [];
		this._dirty = false;
		this._selected = null;
		this.Events.Emit("selection-change", null);
		this.Events.Emit("change");
	}

	public Export(): string {
		this._dirty = false;
		return SerializeLayout(this._layout);
	}

	/** Loads a layout file; returns null, or why the file was refused (the current layout stays). */
	public Import(text: string): string | null {
		try {
			this.Load(ParseLayout(text, this.Widgets));
			return null;
		} catch (error) {
			return (error as Error).message;
		}
	}

	//#endregion

	//#region selection and structure

	public Select(name: string | null): void {
		if (name === this._selected || (name !== null && !this.Find(name))) return;
		this._selected = name;
		this.Events.Emit("selection-change", name);
	}

	/** Adds a widget and selects it. It goes into the given container, else the selected container, else next to the selected widget, else onto the canvas. */
	public Add(type: string, options: AddOptions = {}): LayoutNode {
		const parent = this.ContainerFor(options.Parent);
		const node = CreateNode(type, this.UniqueName(this.NamePrefix(type), this.UsedNames()), this.SnapValue(options.X ?? 16), this.SnapValue(options.Y ?? 16), this.Widgets);
		this.Mutate(() => parent.Children!.push(node));
		this.Select(node.Name);
		return node;
	}

	public Delete(name = this._selected): void {
		const parent = name === null ? null : this.ParentOf(name);
		if (!parent) return;
		this.Mutate(() => parent.Children!.splice(parent.Children!.findIndex((child) => child.Name === name), 1));
		this.Select(parent.Name);
	}

	/** Copies a widget and its children under new names, one grid step down and right, and selects the copy. */
	public Duplicate(name = this._selected): LayoutNode | null {
		const parent = name === null ? null : this.ParentOf(name);
		if (!parent) return null;

		const copy = JSON.parse(JSON.stringify(this.Find(name!))) as LayoutNode;
		const used = this.UsedNames();
		const rename = (node: LayoutNode): void => {
			node.Name = this.UniqueName(this.NamePrefix(node.Type), used);
			node.Children?.forEach(rename);
		};
		rename(copy);
		copy.X += this.Grid;
		copy.Y += this.Grid;
		this.Mutate(() => parent.Children!.splice(parent.Children!.findIndex((child) => child.Name === name) + 1, 0, copy));
		this.Select(copy.Name);
		return copy;
	}

	public BringForward(name: string): void {
		this.Reorder(name, 1);
	}

	public SendBackward(name: string): void {
		this.Reorder(name, -1);
	}

	/** Moves a widget into another container (not into itself or its own children). */
	public Reparent(name: string, target: string): boolean {
		const node = this.Find(name);
		const parent = this.ParentOf(name);
		const container = this.Find(target);
		if (!node || !parent || !container?.Children || this.Contains(node, target)) return false;
		this.Mutate(() => {
			parent.Children!.splice(parent.Children!.indexOf(node), 1);
			container.Children!.push(node);
		});
		return true;
	}

	//#endregion

	//#region geometry

	public MoveTo(name: string, x: number, y: number): void {
		const node = this.Find(name);
		if (!node || node === this._layout.Root) return;
		this.Mutate(() => {
			node.X = FMath.Max(0, this.SnapValue(x));
			node.Y = FMath.Max(0, this.SnapValue(y));
		});
	}

	public ResizeTo(name: string, width: number, height: number): void {
		const node = this.Find(name);
		if (!node) return;
		this.Mutate(() => {
			node.Width = FMath.Max(this.Grid, this.SnapValue(width));
			node.Height = FMath.Max(this.Grid, this.SnapValue(height));
		});
	}

	/**
	 * A mouse drag from `start` (the widget as it was when the drag began) by dx/dy, for whatever anchors it has: a right-
	 * anchored widget's margin shrinks as it moves right, a stretched one moves both edges. Results snap to the grid.
	 */
	public DragTo(name: string, start: LayoutNode, dx: number, dy: number, handle: DragHandle): void {
		const node = this.Find(name);
		if (!node || node === this._layout.Root) return;
		const moveX = handle === "move", moveY = handle === "move";
		const sizeX = handle === "right" || handle === "corner", sizeY = handle === "bottom" || handle === "corner";
		const x = DragAxis(start.AnchorX, start.X, start.Width, start.Right, moveX ? dx : 0, sizeX ? dx : 0);
		const y = DragAxis(start.AnchorY, start.Y, start.Height, start.Bottom, moveY ? dy : 0, sizeY ? dy : 0);
		// Only what the drag changes snaps to the grid: a move keeps an off-grid size, a resize an off-grid position.
		const snap = (value: number, before: number | undefined): number => (value === before ? value : this.SnapValue(value));
		this.Mutate(() => {
			node.X = snap(x.offset, start.X);
			node.Y = snap(y.offset, start.Y);
			node.Width = FMath.Max(this.Grid, snap(x.size, start.Width));
			node.Height = FMath.Max(this.Grid, snap(y.size, start.Height));
			if (x.far !== undefined) node.Right = snap(x.far, start.Right);
			if (y.far !== undefined) node.Bottom = snap(y.far, start.Bottom);
		});
	}

	//#region node graph

	private get Graph(): UiGraph {
		return this._layout.Graph ??= { Nodes: [], Links: [] };
	}

	private GraphNode(id: string): GraphNode | undefined {
		return this._layout.Graph?.Nodes.find((node) => node.Id === id);
	}

	/** Adds an event or action node to the layout's graph, at a free id. */
	public AddGraphNode(kind: GraphNodeKind, type: string, x: number, y: number, params: Record<string, GraphParam>): GraphNode {
		const used = new Set(this._layout.Graph?.Nodes.map((node) => node.Id));
		let n = 1;
		while (used.has(`n${n}`)) n++;
		const node: GraphNode = { Id: `n${n}`, Kind: kind, Type: type, X: this.SnapValue(x), Y: this.SnapValue(y), Params: { ...params } };
		this.Mutate(() => this.Graph.Nodes.push(node));
		return node;
	}

	public MoveGraphNode(id: string, x: number, y: number): void {
		const node = this.GraphNode(id);
		if (!node) return;
		this.Mutate(() => {
			node.X = this.SnapValue(x);
			node.Y = this.SnapValue(y);
		});
	}

	/** Sets a node's param; undefined removes it. */
	public SetGraphParam(id: string, key: string, value: GraphParam | undefined): void {
		const node = this.GraphNode(id);
		if (!node) return;
		this.Mutate(() => {
			if (value === undefined) delete node.Params[key];
			else node.Params[key] = value;
		});
	}

	/** The event an event node listens to, or the action an action node performs. */
	public SetGraphNodeType(id: string, type: string): void {
		const node = this.GraphNode(id);
		if (!node) return;
		this.Mutate(() => { node.Type = type; });
	}

	/** Links a node to the one that follows it. `pin` is the output of a group. Never into an event, onto itself, or twice. */
	public Connect(from: string, to: string, pin?: string): boolean {
		const source = this.GraphNode(from);
		const target = this.GraphNode(to);
		if (!source || !target || target.Kind === GraphNodeKind.Event || from === to) return false;
		if (this.Graph.Links.some((link) => link.From === from && link.To === to && (link.Pin ?? "") === (pin ?? ""))) return false;
		this.Mutate(() => {
			const link: GraphLink = { From: from, To: to };
			if (pin) link.Pin = pin;
			this.Graph.Links.push(link);
		});
		return true;
	}

	/** An empty group, with its Then output, at a point on the graph. */
	public CreateGroup(x: number, y: number): GraphNode {
		let group!: GraphNode;
		this.Mutate(() => {
			group = { Id: this.NextGraphId(), Kind: GraphNodeKind.Group, Type: "group", X: this.SnapValue(x), Y: this.SnapValue(y), Params: { Title: "Group", Members: "", Outputs: "Then" } };
			this.Graph.Nodes.push(group, { Id: this.NextGraphId(), Kind: GraphNodeKind.Output, Type: "Then", X: this.SnapValue(x + 240), Y: this.SnapValue(y), Params: { Group: group.Id } });
		});
		return group;
	}

	/** Collapses the given nodes into one group with a Then output. Links that crossed the boundary leave that output or enter the group. */
	public GroupNodes(ids: readonly string[], x: number, y: number): GraphNode | null {
		const chosen = ids.map((id) => this.GraphNode(id)).filter((node): node is GraphNode => node !== undefined && node.Kind !== GraphNodeKind.Group && node.Kind !== GraphNodeKind.Output);
		if (chosen.length === 0) return null;
		const set = new Set(chosen.map((node) => node.Id));
		let group!: GraphNode;
		this.Mutate(() => {
			group = { Id: this.NextGraphId(), Kind: GraphNodeKind.Group, Type: "group", X: this.SnapValue(x), Y: this.SnapValue(y), Params: { Title: "Group", Members: chosen.map((node) => node.Id).join(","), Outputs: "Then" } };
			const output: GraphNode = { Id: this.NextGraphId(), Kind: GraphNodeKind.Output, Type: "Then", X: this.SnapValue(x + 240), Y: this.SnapValue(y), Params: { Group: group.Id } };
			this.Graph.Nodes.push(group, output);
			for (const link of [...this.Graph.Links]) {
				const fromIn = set.has(link.From);
				const toIn = set.has(link.To);
				if (fromIn && !toIn) {
					this.Graph.Links.push({ From: link.From, To: output.Id });
					link.From = group.Id;
					link.Pin = "Then";
				} else if (!fromIn && toIn) link.To = group.Id;
			}
		});
		return group;
	}

	/** Adds a named output to a group, and the output node inside it. */
	public AddGroupOutput(id: string): GraphNode | null {
		const group = this.GraphNode(id);
		if (!group || group.Kind !== GraphNodeKind.Group) return null;
		const names = (group.Params["Outputs"] as string).split(",").map((name) => name.trim()).filter((name) => name !== "");
		let index = names.length + 1;
		let name = `Out ${index}`;
		while (names.includes(name)) name = `Out ${++index}`;
		let output!: GraphNode;
		this.Mutate(() => {
			group.Params["Outputs"] = [...names, name].join(",");
			output = { Id: this.NextGraphId(), Kind: GraphNodeKind.Output, Type: name, X: this.SnapValue(group.X + 240), Y: this.SnapValue(group.Y + names.length * 40), Params: { Group: group.Id } };
			this.Graph.Nodes.push(output);
		});
		return output;
	}

	private NextGraphId(): string {
		const used = new Set(this._layout.Graph?.Nodes.map((node) => node.Id));
		let n = 1;
		while (used.has(`n${n}`)) n++;
		return `n${n}`;
	}

	public Disconnect(from: string, to: string): void {
		const links = this._layout.Graph?.Links ?? [];
		const index = links.findIndex((link) => link.From === from && link.To === to);
		if (index < 0) return;
		this.Mutate(() => links.splice(index, 1));
	}

	/** Removes a node and every link to or from it. */
	public DeleteGraphNode(id: string): void {
		if (!this.GraphNode(id)) return;
		this.Mutate(() => {
			const graph = this.Graph;
			const node = graph.Nodes.find((item) => item.Id === id)!;
			const drop = new Set<string>([id]);
			if (node.Kind === GraphNodeKind.Group) for (const output of graph.Nodes) if (output.Kind === GraphNodeKind.Output && output.Params["Group"] === id) drop.add(output.Id);
			graph.Nodes = graph.Nodes.filter((item) => !drop.has(item.Id));
			for (const group of graph.Nodes) {
				if (group.Kind !== GraphNodeKind.Group) continue;
				const members = GroupMembers(group).filter((member) => member !== id);
				group.Params["Members"] = members.join(",");
			}
			graph.Links = graph.Links.filter((link) => !drop.has(link.From) && !drop.has(link.To));
		});
	}

	//#region graph variables

	private Variable(name: string): GraphVariable | undefined {
		return this._layout.Graph?.Variables?.find((variable) => variable.Name === name);
	}

	/** Adds a variable at a free name (Variable1, Variable2...), starting at its kind's empty value. */
	public AddGraphVariable(kind: VariableKind = VariableKind.Number): GraphVariable {
		let n = 1;
		while (this.Variable(`Variable${n}`)) n++;
		const variable: GraphVariable = { Name: `Variable${n}`, Kind: kind, Default: Coerce(kind, "") };
		this.Mutate(() => (this.Graph.Variables ??= []).push(variable));
		return variable;
	}

	/** Changes a variable's kind (its default is read as the new kind), default, or the widget it follows (empty: none). */
	public SetGraphVariable(name: string, change: { Kind?: VariableKind; Default?: GraphValue; Widget?: string; }): void {
		const variable = this.Variable(name);
		if (!variable) return;
		this.Mutate(() => {
			if (change.Kind !== undefined) variable.Kind = change.Kind;
			variable.Default = Coerce(variable.Kind, change.Default ?? variable.Default);
			if (change.Widget === "") delete variable.Widget;
			else if (change.Widget !== undefined) variable.Widget = change.Widget;
		});
	}

	/** Renames a variable, and every use of it in the graph: variable params and {Name} in texts. */
	public RenameGraphVariable(name: string, newName: string): boolean {
		const variable = this.Variable(name);
		if (!variable || !Identifier.test(newName) || (newName !== name && this.Variable(newName))) return false;
		const mention = new RegExp(`\\{${name}\\}`, "g");
		this.Mutate(() => {
			variable.Name = newName;
			for (const node of this.Graph.Nodes) {
				for (const [key, value] of Object.entries(node.Params)) {
					if (key === "Variable" && value === name) node.Params[key] = newName;
					else if (typeof value === "string") node.Params[key] = value.replace(mention, `{${newName}}`);
				}
			}
		});
		return true;
	}

	public DeleteGraphVariable(name: string): void {
		const variables = this._layout.Graph?.Variables ?? [];
		const index = variables.findIndex((variable) => variable.Name === name);
		if (index < 0) return;
		this.Mutate(() => variables.splice(index, 1));
	}

	//#endregion

	/** The far margin (Right or Bottom) of a stretched widget. */
	public SetFarMargin(name: string, field: "Right" | "Bottom", value: number): void {
		const node = this.Find(name);
		if (!node) return;
		this.Mutate(() => { node[field] = this.SnapValue(value); });
	}

	/** New anchors for a widget, keeping it where it is inside a parent of the given (measured) size. */
	public SetAnchors(name: string, anchorX: AnchorMode, anchorY: AnchorMode, parentWidth: number, parentHeight: number): void {
		const parent = this.ParentOf(name);
		if (!parent) return;
		const index = parent.Children!.findIndex((child) => child.Name === name);
		this.Mutate(() => { parent.Children![index] = Reanchor(parent.Children![index]!, anchorX, anchorY, parentWidth, parentHeight); });
	}

	/** Starts a mouse drag: one undo step for the whole drag, however many moves it makes. */
	public BeginGesture(): void {
		this.Record();
		this._gesture = true;
	}

	public EndGesture(): void {
		this._gesture = false;
	}

	/** Starts editing a field: its changes, however many, become one undo step, recorded at the first real change. */
	public BeginEdit(): void {
		this._editPending = true;
	}

	public EndEdit(): void {
		this._editPending = false;
		this._gesture = false;
	}

	//#endregion

	//#region properties

	/** Names are what scripts use: identifiers, unique in the layout. */
	public Rename(name: string, newName: string): boolean {
		const node = this.Find(name);
		if (!node || !Identifier.test(newName) || (newName !== name && this.Find(newName))) return false;
		this.Mutate(() => {
			node.Name = newName;
			// The graph refers to widgets by name (its widget params, the widgets variables follow): keep it pointing at this one.
			for (const graphNode of this._layout.Graph?.Nodes ?? []) {
				for (const key of WidgetParams) if (graphNode.Params[key] === name) graphNode.Params[key] = newName;
			}
			for (const variable of this._layout.Graph?.Variables ?? []) if (variable.Widget === name) variable.Widget = newName;
		});
		if (this._selected === name) this._selected = newName;
		return true;
	}

	/** Sets a prop: one of the widget's own, of the right kind; on an open widget (Quasar's) any prop, as JSON. */
	public SetProp(name: string, key: string, value: PropValue): boolean {
		const node = this.Find(name);
		const widget = node ? this.Widgets.Get(node.Type)! : undefined;
		const definition = widget?.Props.find((prop) => prop.Key === key);
		const valid = definition ? IsValidProp(definition, value) : widget?.OpenProps === true && key !== "" && IsJson(value);
		if (!node || !valid) return false;
		this.Mutate(() => { node.Props[key] = value; });
		return true;
	}

	/** A keyboard shortcut of the document ("Ctrl+S") pressing a widget; null takes it off. Returns its written form, or null when it isn't one. */
	public SetHotkey(keys: string, widget: string | null): string | null {
		const hotkey = ParseHotkey(keys);
		if (hotkey === null || (widget !== null && !this.Find(widget))) return null;
		this.Mutate(() => {
			const hotkeys = { ...this._layout.Hotkeys };
			if (widget === null) delete hotkeys[hotkey];
			else hotkeys[hotkey] = widget;
			if (Object.keys(hotkeys).length) this._layout.Hotkeys = hotkeys;
			else delete this._layout.Hotkeys;
		});
		return hotkey;
	}

	/** A prop of a widget follows a variable (model-value both ways); null takes the binding off. */
	public SetBinding(name: string, prop: string, variable: string | null): boolean {
		const node = this.Find(name);
		if (!node || prop === "" || variable === "") return false;
		this.Mutate(() => {
			const bindings = { ...node.Bindings };
			if (variable === null) delete bindings[prop];
			else bindings[prop] = variable;
			if (Object.keys(bindings).length) node.Bindings = bindings;
			else delete node.Bindings;
		});
		return true;
	}

	/** Takes a prop out of an open widget (Quasar's): the component's own default applies again. */
	public ClearProp(name: string, key: string): boolean {
		const node = this.Find(name);
		if (!node || !this.Widgets.Get(node.Type)!.OpenProps || !(key in node.Props)) return false;
		this.Mutate(() => { delete node.Props[key]; });
		return true;
	}

	/** The text of a widget's default slot while it holds no widgets; empty: none. */
	public SetContent(name: string, text: string): void {
		const node = this.Find(name);
		if (!node) return;
		this.Mutate(() => {
			if (text === "") delete node.Content;
			else node.Content = text;
		});
	}

	/** The slot of its parent a widget goes into; null or "default": the default one. */
	public SetSlot(name: string, slot: string | null): boolean {
		const node = this.Find(name);
		const parent = this.ParentOf(name);
		const slots = parent ? this.Widgets.Get(parent.Type)!.Slots : undefined;
		if (!node || !slots || (slot !== null && !slots.includes(slot) && !slots.some((pattern) => SlotPattern(pattern).test(slot)))) return false;
		this.Mutate(() => {
			if (slot === null || slot === "default") delete node.Slot;
			else node.Slot = slot;
		});
		return true;
	}

	/** Puts a directive on a widget ("ripple", "touch-swipe:mouse.left") with its value; undefined takes it off. */
	public SetDirective(name: string, key: string, value: PropValue | undefined): boolean {
		const node = this.Find(name);
		if (!node || !/^[a-z][a-z-]*(:[\w-]+)?(\.[\w-]+)*$/.test(key) || (value !== undefined && !IsJson(value))) return false;
		this.Mutate(() => {
			const directives = { ...node.Directives };
			// one entry per directive: another argument or modifiers replace the old ones
			const base = key.split(/[:.]/)[0]!;
			for (const old of Object.keys(directives)) if (old.split(/[:.]/)[0] === base) delete directives[old];
			if (value !== undefined) directives[key] = value;
			if (Object.keys(directives).length) node.Directives = directives;
			else delete node.Directives;
		});
		return true;
	}

	public SetLayoutName(name: string): void {
		this.Mutate(() => { this._layout.Name = name; });
	}

	public SetScript(script: string): void {
		this.Mutate(() => { this._layout.Script = script; });
	}

	/** Clicks go through the widget to what is under it (a crosshair); the file keeps the flag only when it is on. */
	public SetClickThrough(name: string, on: boolean): void {
		const node = this.Find(name);
		if (!node) return;
		this.Mutate(() => {
			if (on) node.ClickThrough = true;
			else delete node.ClickThrough;
		});
	}

	/** On (the default): the widget's pop-ups stay inside its window. Off: they float above everything (a combo box list); the file keeps the flag only when it is off. */
	public SetEmbedInWindow(name: string, on: boolean): void {
		const node = this.Find(name);
		if (!node) return;
		this.Mutate(() => {
			if (on) delete node.EmbedInWindow;
			else node.EmbedInWindow = false;
		});
	}

	/** Whether the document's empty places let clicks through (a HUD) or it covers what is under it (a pause menu). */
	public SetDocumentClickThrough(on: boolean): void {
		this.Mutate(() => {
			if (on) delete this._layout.ClickThrough;
			else this._layout.ClickThrough = false;
		});
	}

	/** Replaces the layout's skin with a copy of the given one (a preset stays untouched), or removes it. */
	public SetSkin(skin: Skin | null): void {
		this.Mutate(() => {
			if (skin) this._layout.Skin = JSON.parse(JSON.stringify(skin)) as Skin;
			else delete this._layout.Skin;
		});
	}

	/** Sets (or, with undefined, removes) one field of a part's style in one state; false for states the part doesn't have. */
	public SetSkinStyle<K extends keyof PartStyle>(part: SkinPart, state: SkinState, field: K, value: PartStyle[K] | undefined): boolean {
		if (!PartInfo[part].States[state]) return false;
		this.Mutate(() => {
			const skin = this._layout.Skin ??= EmptySkin();
			const style = (skin.Parts[part] ??= {})[state] ??= {};
			if (value === undefined) delete style[field];
			else style[field] = value;
			this.PruneSkin(part, state);
		});
		return true;
	}

	public ClearSkinState(part: SkinPart, state: SkinState): void {
		if (!this._layout.Skin?.Parts[part]?.[state]) return;
		this.Mutate(() => {
			delete this._layout.Skin!.Parts[part]![state];
			this.PruneSkin(part, state);
		});
	}

	/** Empty states and parts are dropped, so the skin file only holds what was really styled. */
	private PruneSkin(part: SkinPart, state: SkinState): void {
		const parts = this._layout.Skin!.Parts;
		if (parts[part]![state] && Object.keys(parts[part]![state]!).length === 0) delete parts[part]![state];
		if (Object.keys(parts[part]!).length === 0) delete parts[part];
	}

	//#endregion

	//#region history, mode, keys

	public Undo(): void {
		this.Travel(this._undo, this._redo);
	}

	public Redo(): void {
		this.Travel(this._redo, this._undo);
	}

	public SetMode(mode: DesignerMode): void {
		if (mode === this._mode) return;
		this._mode = mode;
		this.Events.Emit("mode-change", mode);
	}

	public KeyDown(code: string, modifiers: KeyModifiers = {}): void {
		if (this._mode !== DesignerMode.Design) return;
		const selected = this.Selected;
		if (modifiers.Ctrl) {
			if (code === "KeyZ") this[modifiers.Shift ? "Redo" : "Undo"]();
			else if (code === "KeyY") this.Redo();
			else if (code === "KeyD") this.Duplicate();
			return;
		}
		if (code === "Delete") this.Delete();
		else if (code === "Escape") this.Select(selected ? this.ParentOf(selected.Name)?.Name ?? null : null);
		else if (selected && code in NudgeDirections) this.Nudge(selected, NudgeDirections[code]!, modifiers.Shift ? this.Grid : 1);
	}

	//#endregion

	//#region internals

	private Nudge(node: LayoutNode, [dx, dy]: [number, number], step: number): void {
		this.Mutate(() => {
			node.X = FMath.Max(0, node.X + dx * step);
			node.Y = FMath.Max(0, node.Y + dy * step);
		});
	}

	private Reorder(name: string, delta: 1 | -1): void {
		const parent = this.ParentOf(name);
		if (!parent) return;
		const children = parent.Children!;
		const index = children.findIndex((child) => child.Name === name);
		const target = index + delta;
		if (target < 0 || target >= children.length) return;
		this.Mutate(() => children.splice(target, 0, ...children.splice(index, 1)));
	}

	private ContainerFor(requested: string | undefined): LayoutNode {
		const asked = requested === undefined ? undefined : this.Find(requested);
		if (asked?.Children) return asked;
		const selected = this.Selected;
		if (selected?.Children) return selected;
		return (selected && this.ParentOf(selected.Name)) ?? this._layout.Root;
	}

	/** "Group box" -> "GroupBox": the start of generated widget names. */
	private NamePrefix(type: string): string {
		return this.Widgets.Get(type)!.Label.split(" ").map((word) => word[0]!.toUpperCase() + word.slice(1)).join("");
	}

	private Contains(node: LayoutNode, name: string): boolean {
		return node.Name === name || (node.Children ?? []).some((child) => this.Contains(child, name));
	}

	private UsedNames(): Set<string> {
		return new Set(this.Hierarchy.map((entry) => entry.Node.Name));
	}

	private UniqueName(prefix: string, used: Set<string>): string {
		let n = 1;
		while (used.has(`${prefix}${n}`)) n++;
		used.add(`${prefix}${n}`);
		return `${prefix}${n}`;
	}

	private SnapValue(value: number): number {
		return this.Snap ? FMath.Round(value / this.Grid) * this.Grid : FMath.Round(value);
	}

	private Mutate(change: () => void): void {
		this.Record();
		change();
		this._dirty = true;
		this.Events.Emit("change");
	}

	private Record(): void {
		if (this._gesture) return;
		if (this._editPending) {
			this._editPending = false;
			this._gesture = true;
		}
		this._undo.push(SerializeLayout(this._layout));
		if (this._undo.length > MaxUndo) this._undo.shift();
		this._redo = [];
	}

	private Travel(from: string[], to: string[]): void {
		const snapshot = from.pop();
		if (snapshot === undefined) return;
		to.push(SerializeLayout(this._layout));
		this._layout = JSON.parse(snapshot) as UiLayout;
		this._dirty = true;
		if (this._selected !== null && !this.Find(this._selected)) this.Select(null);
		this.Events.Emit("change");
	}

	//#endregion
}

/** A slot name Quasar gives as a pattern ("body-cell-[name]"): any name in its place matches. */
function SlotPattern(pattern: string): RegExp {
	return new RegExp(`^${pattern.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\\?\[[^\]]+\\?\]/g, "[\\w-]+")}$`);
}
