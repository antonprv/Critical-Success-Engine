// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Coerce, EGraphNodeKind, GroupMembers, EVariableKind, type FGraphLink, type FGraphNode, type GraphParam, type GraphValue, type FGraphVariable, type FUiGraph } from "@cse/ui";

/** The params of graph nodes that name a widget. */
const WidgetParams = ["Widget", "Check"];

const Identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Node-graph edits for one layout. The designer still owns undo, the grid
 * and the widget tree, and calls these inside that policy.
 */
export class CSDesignerGraph {
	public constructor(
		private readonly _ensure: () => FUiGraph,
		private readonly _peek: () => FUiGraph | undefined,
		private readonly _mutate: (change: () => void) => void,
		private readonly _snap: (value: number) => number,
	) {}

	private NodeInternal(id: string): FGraphNode | undefined {
		return this._peek()?.Nodes.find((node) => node.Id === id);
	}

	private NextIdInternal(): string {
		const used = new Set(this._peek()?.Nodes.map((node) => node.Id));
		let n = 1;
		while (used.has(`n${n}`)) n++;
		return `n${n}`;
	}

	private VariableInternal(name: string): FGraphVariable | undefined {
		return this._peek()?.Variables?.find((variable) => variable.Name === name);
	}

	/** Adds an event or action node at a free id. */
	public AddGraphNode(kind: EGraphNodeKind, type: string, x: number, y: number, params: Record<string, GraphParam>): FGraphNode {
		const used = new Set(this._peek()?.Nodes.map((node) => node.Id));
		let n = 1;
		while (used.has(`n${n}`)) n++;
		const node: FGraphNode = { Id: `n${n}`, Kind: kind, Type: type, X: this._snap(x), Y: this._snap(y), Params: { ...params } };
		this._mutate(() => this._ensure().Nodes.push(node));
		return node;
	}

	public MoveGraphNode(id: string, x: number, y: number): void {
		const node = this.NodeInternal(id);
		if (!node) return;
		this._mutate(() => {
			node.X = this._snap(x);
			node.Y = this._snap(y);
		});
	}

	/** Sets a node's param; undefined removes it. */
	public SetGraphParam(id: string, key: string, value: GraphParam | undefined): void {
		const node = this.NodeInternal(id);
		if (!node) return;
		this._mutate(() => {
			if (value === undefined) delete node.Params[key];
			else node.Params[key] = value;
		});
	}

	/** The event an event node listens to, or the action an action node performs. */
	public SetGraphNodeType(id: string, type: string): void {
		const node = this.NodeInternal(id);
		if (!node) return;
		this._mutate(() => { node.Type = type; });
	}

	/** Links a node to the one that follows it. `pin` is the output of a group. Never into an event, onto itself, or twice. */
	public Connect(from: string, to: string, pin?: string): boolean {
		const source = this.NodeInternal(from);
		const target = this.NodeInternal(to);
		if (!source || !target || target.Kind === EGraphNodeKind.Event || from === to) return false;
		if (this._ensure().Links.some((link) => link.From === from && link.To === to && (link.Pin ?? "") === (pin ?? ""))) return false;
		this._mutate(() => {
			const link: FGraphLink = { From: from, To: to };
			if (pin) link.Pin = pin;
			this._ensure().Links.push(link);
		});
		return true;
	}

	/** An empty group, with its Then output, at a point on the graph. */
	public CreateGroup(x: number, y: number): FGraphNode {
		let group!: FGraphNode;
		this._mutate(() => {
			group = { Id: this.NextIdInternal(), Kind: EGraphNodeKind.Group, Type: "group", X: this._snap(x), Y: this._snap(y), Params: { Title: "Group", Members: "", Outputs: "Then" } };
			this._ensure().Nodes.push(group, { Id: this.NextIdInternal(), Kind: EGraphNodeKind.Output, Type: "Then", X: this._snap(x + 240), Y: this._snap(y), Params: { Group: group.Id } });
		});
		return group;
	}

	/** Collapses the given nodes into one group with a Then output. Links that crossed the boundary leave that output or enter the group. */
	public GroupNodes(ids: readonly string[], x: number, y: number): FGraphNode | null {
		const chosen = ids.map((id) => this.NodeInternal(id)).filter((node): node is FGraphNode => node !== undefined && node.Kind !== EGraphNodeKind.Group && node.Kind !== EGraphNodeKind.Output);
		if (chosen.length === 0) return null;
		const set = new Set(chosen.map((node) => node.Id));
		let group!: FGraphNode;
		this._mutate(() => {
			group = { Id: this.NextIdInternal(), Kind: EGraphNodeKind.Group, Type: "group", X: this._snap(x), Y: this._snap(y), Params: { Title: "Group", Members: chosen.map((node) => node.Id).join(","), Outputs: "Then" } };
			const output: FGraphNode = { Id: this.NextIdInternal(), Kind: EGraphNodeKind.Output, Type: "Then", X: this._snap(x + 240), Y: this._snap(y), Params: { Group: group.Id } };
			this._ensure().Nodes.push(group, output);
			for (const link of [...this._ensure().Links]) {
				const fromIn = set.has(link.From);
				const toIn = set.has(link.To);
				if (fromIn && !toIn) {
					this._ensure().Links.push({ From: link.From, To: output.Id });
					link.From = group.Id;
					link.Pin = "Then";
				} else if (!fromIn && toIn) link.To = group.Id;
			}
		});
		return group;
	}

	/** Adds a named output to a group, and the output node inside it. */
	public AddGroupOutput(id: string): FGraphNode | null {
		const group = this.NodeInternal(id);
		if (!group || group.Kind !== EGraphNodeKind.Group) return null;
		const names = (group.Params["Outputs"] as string).split(",").map((name) => name.trim()).filter((name) => name !== "");
		let index = names.length + 1;
		let name = `Out ${index}`;
		while (names.includes(name)) name = `Out ${++index}`;
		let output!: FGraphNode;
		this._mutate(() => {
			group.Params["Outputs"] = [...names, name].join(",");
			output = { Id: this.NextIdInternal(), Kind: EGraphNodeKind.Output, Type: name, X: this._snap(group.X + 240), Y: this._snap(group.Y + names.length * 40), Params: { Group: group.Id } };
			this._ensure().Nodes.push(output);
		});
		return output;
	}

	public Disconnect(from: string, to: string): void {
		const links = this._peek()?.Links ?? [];
		const index = links.findIndex((link) => link.From === from && link.To === to);
		if (index < 0) return;
		this._mutate(() => links.splice(index, 1));
	}

	/** Removes a node and every link to or from it. */
	public DeleteGraphNode(id: string): void {
		if (!this.NodeInternal(id)) return;
		this._mutate(() => {
			const graph = this._ensure();
			const node = graph.Nodes.find((item) => item.Id === id)!;
			const drop = new Set<string>([id]);
			if (node.Kind === EGraphNodeKind.Group) for (const output of graph.Nodes) if (output.Kind === EGraphNodeKind.Output && output.Params["Group"] === id) drop.add(output.Id);
			graph.Nodes = graph.Nodes.filter((item) => !drop.has(item.Id));
			for (const group of graph.Nodes) {
				if (group.Kind !== EGraphNodeKind.Group) continue;
				const members = GroupMembers(group).filter((member) => member !== id);
				group.Params["Members"] = members.join(",");
			}
			graph.Links = graph.Links.filter((link) => !drop.has(link.From) && !drop.has(link.To));
		});
	}

	/** Adds a variable at a free name (Variable1, Variable2...), starting at its kind's empty value. */
	public AddGraphVariable(kind: EVariableKind = EVariableKind.Number): FGraphVariable {
		let n = 1;
		while (this.VariableInternal(`Variable${n}`)) n++;
		const variable: FGraphVariable = { Name: `Variable${n}`, Kind: kind, Default: Coerce(kind, "") };
		this._mutate(() => (this._ensure().Variables ??= []).push(variable));
		return variable;
	}

	/** Changes a variable's kind (its default is read as the new kind), default, or the widget it follows (empty: none). */
	public SetGraphVariable(name: string, change: { Kind?: EVariableKind; Default?: GraphValue; Widget?: string; }): void {
		const variable = this.VariableInternal(name);
		if (!variable) return;
		this._mutate(() => {
			if (change.Kind !== undefined) variable.Kind = change.Kind;
			variable.Default = Coerce(variable.Kind, change.Default ?? variable.Default);
			if (change.Widget === "") delete variable.Widget;
			else if (change.Widget !== undefined) variable.Widget = change.Widget;
		});
	}

	/** Renames a variable, and every use of it in the graph: variable params and {Name} in texts. */
	public RenameGraphVariable(name: string, newName: string): boolean {
		const variable = this.VariableInternal(name);
		if (!variable || !Identifier.test(newName) || (newName !== name && this.VariableInternal(newName))) return false;
		const mention = new RegExp(`\\{${name}\\}`, "g");
		this._mutate(() => {
			variable.Name = newName;
			for (const node of this._ensure().Nodes) {
				for (const [key, value] of Object.entries(node.Params)) {
					if (key === "Variable" && value === name) node.Params[key] = newName;
					else if (typeof value === "string") node.Params[key] = value.replace(mention, `{${newName}}`);
				}
			}
		});
		return true;
	}

	public DeleteGraphVariable(name: string): void {
		const variables = this._peek()?.Variables ?? [];
		const index = variables.findIndex((variable) => variable.Name === name);
		if (index < 0) return;
		this._mutate(() => variables.splice(index, 1));
	}

	/** Keeps widget params and followed widgets pointing at a renamed widget. */
	public RenameWidget(name: string, newName: string): void {
		const graph = this._peek();
		if (!graph) return;
		for (const graphNode of graph.Nodes) {
			for (const key of WidgetParams) if (graphNode.Params[key] === name) graphNode.Params[key] = newName;
		}
		for (const variable of graph.Variables ?? []) if (variable.Widget === name) variable.Widget = newName;
	}
}

/** @deprecated Use CSDesignerGraph. */
export { CSDesignerGraph as DesignerGraph };
