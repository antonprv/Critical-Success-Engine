// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSEventHub } from "@cse/ui";
import { PartInfo, type PartStyle, type Skin, type ESkinPart, type ESkinState } from "@cse/ui";
import type { FKeyModifiers } from "@cse/ui";
import { EAnchorMode, Reanchor } from "@cse/ui";
import { EVariableKind, type FGraphNode, type EGraphNodeKind, type GraphParam, type GraphValue, type FGraphVariable } from "@cse/ui";
import { CreateNode, NewLayout, ParseHotkey, ParseLayout, SerializeLayout, type FLayoutNode, type FPropValue, type FUiLayout } from "@cse/ui";
import { BuiltInWidgets, type CSWidgetRegistry } from "@cse/ui";
import { AllocateWidgetName, DuplicateWidget } from "./DesignerWidgetNames";
import { PlanWidgetMove, PlanWidgetReorder } from "./DesignerWidgetOrder";
import { PlanClearProp, PlanSetDirective, PlanSetProp, PlanSetSlot } from "./DesignerWidgetProperties";
import { CSDesignerHistory } from "./DesignerHistory";
import { CSDesignerGraph } from "./DesignerGraph";
import { ApplyWidgetDrag, type EDesignerDragHandle } from "./DesignerDragGeometry";
export type { EDesignerDragHandle, DragHandle } from "./DesignerDragGeometry";
import { ClearSkinStyle, ReplaceSkin, WriteSkinStyle } from "./DesignerSkinEdits";
export const enum EDesignerMode {
	Design = "design",
	Preview = "preview",
	/** The layout runs as it would in the game: scripts, dialogs and widget logic, without the design overlay. */
	Simulate = "simulate",
}

/** @deprecated Use EDesignerMode. */
export { EDesignerMode as DesignerMode };

export interface FHierarchyEntry {
	Node: FLayoutNode;
	Depth: number;
	Parent: FLayoutNode | null;
}

export interface FDesignerAddOptions {
	/** Container to add into; ignored when it isn't one. */
	Parent?: string;
	X?: number;
	Y?: number;
}

export type FDesignerEvents = {
	change: [];
	"selection-change": [name: string | null];
	"mode-change": [mode: EDesignerMode];
};

const NudgeDirections: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;


/** The UI designer's document and every editing operation on it. No DOM: the Vue editor only draws this and forwards input. */
export class CSDesignerController {
	public readonly Events = new CSEventHub<FDesignerEvents>();
	public Grid = 8;
	public Snap = true;

	private _layout!: FUiLayout;
	private _selected: string | null = null;
	private _mode = EDesignerMode.Design;
	private _dirty = false;
	private readonly _history = new CSDesignerHistory();
	private _graphEdits?: CSDesignerGraph;

	/** `widgets`: the widget types this designer offers and understands (built-ins plus your own). */
	public constructor(layout?: FUiLayout, public readonly Widgets: CSWidgetRegistry = BuiltInWidgets) {
		this.Load(layout ?? NewLayout("Untitled"));
	}

	public get Layout(): FUiLayout { return this._layout; }
	public get SelectedName(): string | null { return this._selected; }
	public get Selected(): FLayoutNode | null { return this._selected === null ? null : this.Find(this._selected)!; }
	public get Mode(): EDesignerMode { return this._mode; }
	/** Changed since the last New, Load, Import or Export. */
	public get Dirty(): boolean { return this._dirty; }
	public get CanUndo(): boolean { return this._history.CanUndo; }
	public get CanRedo(): boolean { return this._history.CanRedo; }

	/** Every widget, depth first: what the hierarchy panel shows. */
	public get Hierarchy(): FHierarchyEntry[] {
		const out: FHierarchyEntry[] = [];
		const walk = (node: FLayoutNode, depth: number, parent: FLayoutNode | null): void => {
			out.push({ Node: node, Depth: depth, Parent: parent });
			for (const child of node.Children ?? []) walk(child, depth + 1, node);
		};
		walk(this._layout.Root, 0, null);
		return out;
	}

	public Find(name: string): FLayoutNode | undefined {
		return this.Hierarchy.find((entry) => entry.Node.Name === name)?.Node;
	}

	public ParentOf(name: string): FLayoutNode | null {
		return this.Hierarchy.find((entry) => entry.Node.Name === name)?.Parent ?? null;
	}

	//#region files

	public New(name = "Untitled"): void {
		this.Load(NewLayout(name));
	}

	/** Starts editing a copy of the layout, with no selection and no history. */
	public Load(layout: FUiLayout): void {
		this._layout = JSON.parse(SerializeLayout(layout)) as FUiLayout;
		this._history.Clear();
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
	public Add(type: string, options: FDesignerAddOptions = {}): FLayoutNode {
		const parent = this.ContainerForInternal(options.Parent);
		const node = CreateNode(type, AllocateWidgetName(type, this.Widgets, this.UsedNamesInternal()), this.SnapValueInternal(options.X ?? 16), this.SnapValueInternal(options.Y ?? 16), this.Widgets);
		this.MutateInternal(() => parent.Children!.push(node));
		this.Select(node.Name);
		return node;
	}

	public Delete(name = this._selected): void {
		const parent = name === null ? null : this.ParentOf(name);
		if (!parent) return;
		this.MutateInternal(() => parent.Children!.splice(parent.Children!.findIndex((child) => child.Name === name), 1));
		this.Select(parent.Name);
	}

	/** Copies a widget and its children under new names, one grid step down and right, and selects the copy. */
	public Duplicate(name = this._selected): FLayoutNode | null {
		const parent = name === null ? null : this.ParentOf(name);
		if (!parent) return null;

		const copy = DuplicateWidget(this.Find(name!)!, this.Widgets, this.UsedNamesInternal(), this.Grid);
		this.MutateInternal(() => parent.Children!.splice(parent.Children!.findIndex((child) => child.Name === name) + 1, 0, copy));
		this.Select(copy.Name);
		return copy;
	}

	public BringForward(name: string): void {
		this.ReorderInternal(name, 1);
	}

	public SendBackward(name: string): void {
		this.ReorderInternal(name, -1);
	}

	/** Moves a widget into another container (not into itself or its own children). */
	public Reparent(name: string, target: string): boolean {
		const move = PlanWidgetMove(this.Find(name), this.ParentOf(name), this.Find(target));
		if (!move) return false;
		this.MutateInternal(move);
		return true;
	}

	//#endregion

	//#region geometry

	public MoveTo(name: string, x: number, y: number): void {
		const node = this.Find(name);
		if (!node || node === this._layout.Root) return;
		this.MutateInternal(() => {
			node.X = FMath.Max(0, this.SnapValueInternal(x));
			node.Y = FMath.Max(0, this.SnapValueInternal(y));
		});
	}

	public ResizeTo(name: string, width: number, height: number): void {
		const node = this.Find(name);
		if (!node) return;
		this.MutateInternal(() => {
			node.Width = FMath.Max(this.Grid, this.SnapValueInternal(width));
			node.Height = FMath.Max(this.Grid, this.SnapValueInternal(height));
		});
	}

	/**
	 * A mouse drag from `start` (the widget as it was when the drag began) by dx/dy, for whatever anchors it has: a right-
	 * anchored widget's margin shrinks as it moves right, a stretched one moves both edges. Results snap to the grid.
	 */
	public DragTo(name: string, start: FLayoutNode, dx: number, dy: number, handle: EDesignerDragHandle): void {
		const node = this.Find(name);
		if (!node || node === this._layout.Root) return;
		this.MutateInternal(() => ApplyWidgetDrag(node, start, dx, dy, handle, this.Grid, (value) => this.SnapValueInternal(value)));
	}

	//#region node graph

	/** Built on first use, so the callbacks see the same receiver a reactive proxy uses. */
	private GraphEditsInternal(): CSDesignerGraph {
		return this._graphEdits ??= new CSDesignerGraph(
			() => (this._layout.Graph ??= { Nodes: [], Links: [] }),
			() => this._layout.Graph,
			(change) => this.MutateInternal(change),
			(value) => this.SnapValueInternal(value),
		);
	}

	/** Adds an event or action node to the layout's graph, at a free id. */
	public AddGraphNode(kind: EGraphNodeKind, type: string, x: number, y: number, params: Record<string, GraphParam>): FGraphNode {
		return this.GraphEditsInternal().AddGraphNode(kind, type, x, y, params);
	}

	public MoveGraphNode(id: string, x: number, y: number): void {
		this.GraphEditsInternal().MoveGraphNode(id, x, y);
	}

	/** Sets a node's param; undefined removes it. */
	public SetGraphParam(id: string, key: string, value: GraphParam | undefined): void {
		this.GraphEditsInternal().SetGraphParam(id, key, value);
	}

	/** The event an event node listens to, or the action an action node performs. */
	public SetGraphNodeType(id: string, type: string): void {
		this.GraphEditsInternal().SetGraphNodeType(id, type);
	}

	/** Links a node to the one that follows it. `pin` is the output of a group. Never into an event, onto itself, or twice. */
	public Connect(from: string, to: string, pin?: string): boolean {
		return this.GraphEditsInternal().Connect(from, to, pin);
	}

	/** An empty group, with its Then output, at a point on the graph. */
	public CreateGroup(x: number, y: number): FGraphNode {
		return this.GraphEditsInternal().CreateGroup(x, y);
	}

	/** Collapses the given nodes into one group with a Then output. Links that crossed the boundary leave that output or enter the group. */
	public GroupNodes(ids: readonly string[], x: number, y: number): FGraphNode | null {
		return this.GraphEditsInternal().GroupNodes(ids, x, y);
	}

	/** Adds a named output to a group, and the output node inside it. */
	public AddGroupOutput(id: string): FGraphNode | null {
		return this.GraphEditsInternal().AddGroupOutput(id);
	}

	public Disconnect(from: string, to: string): void {
		this.GraphEditsInternal().Disconnect(from, to);
	}

	/** Removes a node and every link to or from it. */
	public DeleteGraphNode(id: string): void {
		this.GraphEditsInternal().DeleteGraphNode(id);
	}

	//#region graph variables

	/** Adds a variable at a free name (Variable1, Variable2...), starting at its kind's empty value. */
	public AddGraphVariable(kind: EVariableKind = EVariableKind.Number): FGraphVariable {
		return this.GraphEditsInternal().AddGraphVariable(kind);
	}

	/** Changes a variable's kind (its default is read as the new kind), default, or the widget it follows (empty: none). */
	public SetGraphVariable(name: string, change: { Kind?: EVariableKind; Default?: GraphValue; Widget?: string; }): void {
		this.GraphEditsInternal().SetGraphVariable(name, change);
	}

	/** Renames a variable, and every use of it in the graph: variable params and {Name} in texts. */
	public RenameGraphVariable(name: string, newName: string): boolean {
		return this.GraphEditsInternal().RenameGraphVariable(name, newName);
	}

	public DeleteGraphVariable(name: string): void {
		this.GraphEditsInternal().DeleteGraphVariable(name);
	}

	//#endregion

	/** The far margin (Right or Bottom) of a stretched widget. */
	public SetFarMargin(name: string, field: "Right" | "Bottom", value: number): void {
		const node = this.Find(name);
		if (!node) return;
		this.MutateInternal(() => { node[field] = this.SnapValueInternal(value); });
	}

	/** New anchors for a widget, keeping it where it is inside a parent of the given (measured) size. */
	public SetAnchors(name: string, anchorX: EAnchorMode, anchorY: EAnchorMode, parentWidth: number, parentHeight: number): void {
		const parent = this.ParentOf(name);
		if (!parent) return;
		const index = parent.Children!.findIndex((child) => child.Name === name);
		this.MutateInternal(() => { parent.Children![index] = Reanchor(parent.Children![index]!, anchorX, anchorY, parentWidth, parentHeight); });
	}

	/** Starts a mouse drag: one undo step for the whole drag, however many moves it makes. */
	public BeginGesture(): void {
		this._history.BeginGesture(this._layout);
	}

	public EndGesture(): void {
		this._history.EndGesture();
	}

	/** Starts editing a field: its changes, however many, become one undo step, recorded at the first real change. */
	public BeginEdit(): void {
		this._history.BeginEdit();
	}

	public EndEdit(): void {
		this._history.EndEdit();
	}

	//#endregion

	//#region properties

	/** Names are what scripts use: identifiers, unique in the layout. */
	public Rename(name: string, newName: string): boolean {
		const node = this.Find(name);
		if (!node || !Identifier.test(newName) || (newName !== name && this.Find(newName))) return false;
		this.MutateInternal(() => {
			node.Name = newName;
			// The graph refers to widgets by name: keep those references on this widget.
			this.GraphEditsInternal().RenameWidget(name, newName);
		});
		if (this._selected === name) this._selected = newName;
		return true;
	}

	/** Sets a prop: one of the widget's own, of the right kind; on an open widget (Quasar's) any prop, as JSON. */
	public SetProp(name: string, key: string, value: FPropValue): boolean {
		const edit = PlanSetProp(this.Find(name), this.Widgets, key, value);
		if (!edit) return false;
		this.MutateInternal(edit);
		return true;
	}

	/** A keyboard shortcut of the document ("Ctrl+S") pressing a widget; null takes it off. Returns its written form, or null when it isn't one. */
	public SetHotkey(keys: string, widget: string | null): string | null {
		const hotkey = ParseHotkey(keys);
		if (hotkey === null || (widget !== null && !this.Find(widget))) return null;
		this.MutateInternal(() => {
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
		this.MutateInternal(() => {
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
		const edit = PlanClearProp(this.Find(name), this.Widgets, key);
		if (!edit) return false;
		this.MutateInternal(edit);
		return true;
	}

	/** The text of a widget's default slot while it holds no widgets; empty: none. */
	public SetContent(name: string, text: string): void {
		const node = this.Find(name);
		if (!node) return;
		this.MutateInternal(() => {
			if (text === "") delete node.Content;
			else node.Content = text;
		});
	}

	/** The slot of its parent a widget goes into; null or "default": the default one. */
	public SetSlot(name: string, slot: string | null): boolean {
		const edit = PlanSetSlot(this.Find(name), this.ParentOf(name), this.Widgets, slot);
		if (!edit) return false;
		this.MutateInternal(edit);
		return true;
	}

	/** Puts a directive on a widget ("ripple", "touch-swipe:mouse.left") with its value; undefined takes it off. */
	public SetDirective(name: string, key: string, value: FPropValue | undefined): boolean {
		const edit = PlanSetDirective(this.Find(name), key, value);
		if (!edit) return false;
		this.MutateInternal(edit);
		return true;
	}

	public SetLayoutName(name: string): void {
		this.MutateInternal(() => { this._layout.Name = name; });
	}

	public SetScript(script: string): void {
		this.MutateInternal(() => { this._layout.Script = script; });
	}

	/** Clicks go through the widget to what is under it (a crosshair); the file keeps the flag only when it is on. */
	public SetClickThrough(name: string, on: boolean): void {
		const node = this.Find(name);
		if (!node) return;
		this.MutateInternal(() => {
			if (on) node.ClickThrough = true;
			else delete node.ClickThrough;
		});
	}

	/** On (the default): the widget's pop-ups stay inside its window. Off: they float above everything (a combo box list); the file keeps the flag only when it is off. */
	public SetEmbedInWindow(name: string, on: boolean): void {
		const node = this.Find(name);
		if (!node) return;
		this.MutateInternal(() => {
			if (on) delete node.EmbedInWindow;
			else node.EmbedInWindow = false;
		});
	}

	/** Whether the document's empty places let clicks through (a HUD) or it covers what is under it (a pause menu). */
	public SetDocumentClickThrough(on: boolean): void {
		this.MutateInternal(() => {
			if (on) delete this._layout.ClickThrough;
			else this._layout.ClickThrough = false;
		});
	}

	/** Replaces the layout's skin with a copy of the given one (a preset stays untouched), or removes it. */
	public SetSkin(skin: Skin | null): void {
		this.MutateInternal(() => ReplaceSkin(this._layout, skin));
	}

	/** Sets (or, with undefined, removes) one field of a part's style in one state; false for states the part doesn't have. */
	public SetSkinStyle<K extends keyof PartStyle>(part: ESkinPart, state: ESkinState, field: K, value: PartStyle[K] | undefined): boolean {
		if (!PartInfo[part].States[state]) return false;
		this.MutateInternal(() => WriteSkinStyle(this._layout, part, state, field, value));
		return true;
	}

	public ClearSkinState(part: ESkinPart, state: ESkinState): void {
		if (!this._layout.Skin?.Parts[part]?.[state]) return;
		this.MutateInternal(() => ClearSkinStyle(this._layout.Skin!, part, state));
	}

	//#endregion

	//#region history, mode, keys

	public Undo(): void {
		this.RestoreInternal(this._history.Undo(this._layout));
	}

	public Redo(): void {
		this.RestoreInternal(this._history.Redo(this._layout));
	}

	public SetMode(mode: EDesignerMode): void {
		if (mode === this._mode) return;
		this._mode = mode;
		this.Events.Emit("mode-change", mode);
	}

	public KeyDown(code: string, modifiers: FKeyModifiers = {}): void {
		if (this._mode !== EDesignerMode.Design) return;
		const selected = this.Selected;
		if (modifiers.Ctrl) {
			if (code === "KeyZ") this[modifiers.Shift ? "Redo" : "Undo"]();
			else if (code === "KeyY") this.Redo();
			else if (code === "KeyD") this.Duplicate();
			return;
		}
		if (code === "Delete") this.Delete();
		else if (code === "Escape") this.Select(selected ? this.ParentOf(selected.Name)?.Name ?? null : null);
		else if (selected && code in NudgeDirections) this.NudgeInternal(selected, NudgeDirections[code]!, modifiers.Shift ? this.Grid : 1);
	}

	//#endregion

	//#region internals

	private NudgeInternal(node: FLayoutNode, [dx, dy]: [number, number], step: number): void {
		this.MutateInternal(() => {
			node.X = FMath.Max(0, node.X + dx * step);
			node.Y = FMath.Max(0, node.Y + dy * step);
		});
	}

	private ReorderInternal(name: string, delta: 1 | -1): void {
		const reorder = PlanWidgetReorder(this.ParentOf(name), name, delta);
		if (reorder) this.MutateInternal(reorder);
	}

	private ContainerForInternal(requested: string | undefined): FLayoutNode {
		const asked = requested === undefined ? undefined : this.Find(requested);
		if (asked?.Children) return asked;
		const selected = this.Selected;
		if (selected?.Children) return selected;
		return (selected && this.ParentOf(selected.Name)) ?? this._layout.Root;
	}

	/** "Group box" -> "GroupBox": the start of generated widget names. */
	private UsedNamesInternal(): Set<string> {
		return new Set(this.Hierarchy.map((entry) => entry.Node.Name));
	}

	private SnapValueInternal(value: number): number {
		return this.Snap ? FMath.Round(value / this.Grid) * this.Grid : FMath.Round(value);
	}

	private MutateInternal(change: () => void): void {
		this._history.Record(this._layout);
		change();
		this._dirty = true;
		this.Events.Emit("change");
	}

	private RestoreInternal(snapshot: string | undefined): void {
		if (snapshot === undefined) return;
		this._layout = JSON.parse(snapshot) as FUiLayout;
		this._dirty = true;
		if (this._selected !== null && !this.Find(this._selected)) this.Select(null);
		this.Events.Emit("change");
	}

	//#endregion
}

/** @deprecated Use FHierarchyEntry. */
export type { FHierarchyEntry as HierarchyEntry };

/** @deprecated Use FDesignerAddOptions. */
export type { FDesignerAddOptions as AddOptions };

/** @deprecated Use FDesignerEvents. */
export type { FDesignerEvents as DesignerEvents };

/** @deprecated Use CSDesignerController. */
export { CSDesignerController as DesignerController };
