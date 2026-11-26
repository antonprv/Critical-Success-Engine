// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { DockItem } from "@cse/ui";

export type EDesignerShellPreset = "design" | "code" | "nodes" | "minimal" | "wide" | "float";

/** Builds the saved arrangements and projects the panels visible in each workspace. */
export function CreateDesignerDock() {
	let buildSerial = 0;
	function DockPanel(name: string, title: string, extra: Record<string, unknown> = {}): DockItem {
		return { Name: name, Type: "panel", Props: { Title: title, Views: name === "palette" ? ["list", "tiles", "columns"] : [], ...extra } };
	}
	function DockSplit(axis: "horizontal" | "vertical", children: DockItem[], weights: number[]): DockItem {
		buildSerial += 1;
		return { Name: `Dock${buildSerial}`, Type: "split", Props: { Axis: axis, Weights: weights }, Children: children };
	}
	function BuildShellTree(preset: EDesignerShellPreset, hasProject: boolean): DockItem {
		buildSerial = 0;
		const palette = DockPanel("palette", "Palette");
		const hierarchy = DockPanel("hierarchy", "Hierarchy");
		const project = DockPanel("project", "Project");
		const center = DockPanel("center", "Canvas");
		const properties = DockPanel("properties", "Properties");
		const leftStack = hasProject
			? DockSplit("vertical", [palette, hierarchy, project], [1.2, 0.7, 1.1])
			: DockSplit("vertical", [palette, hierarchy], [1.2, 0.8]);
		if (preset === "design") return DockSplit("horizontal", [leftStack, center, properties], [1, 4, 1.2]);
		if (preset === "nodes") {
			const components = DockPanel("hierarchy", "Components");
			const documents = DockPanel("project", "Documents");
			const side = hasProject ? DockSplit("vertical", [components, documents], [1, 1]) : components;
			return DockSplit("horizontal", [side, center, properties], [1, 4, 1.2]);
		}
		if (preset === "wide") return DockSplit("horizontal", [center, properties], [4, 1.2]);
		if (preset === "code" || preset === "minimal") return center;
		const floatPanels: DockItem[] = [
			{ ...palette, Props: { ...palette.Props, X: 12, Y: 12, Z: 3 } },
			{ ...hierarchy, Props: { ...hierarchy.Props, X: 260, Y: 12, Z: 2 } },
			...(hasProject ? [{ ...project, Props: { ...project.Props, X: 248, Y: 12, Z: 1 } }] : []),
			{ ...center, Props: { ...center.Props, X: 12, Y: 200, Z: 1 } },
			{ ...properties, Props: { ...properties.Props, X: 520, Y: 12, Z: 2 } },
		];
		return { Name: "DockFloat", Type: "float", Props: {}, Children: floatPanels };
	}
	function CloneDock(node: DockItem): DockItem {
		const props = node.Type === "panel" ? node.Props : { ...node.Props };
		if (Array.isArray(node.Props["Weights"])) props["Weights"] = [...(node.Props["Weights"] as number[])];
		const clone: DockItem = { Name: node.Name, Type: node.Type, Props: props };
		if (node.Children) clone.Children = node.Children.map(CloneDock);
		return clone;
	}
	function PrunePanels(node: DockItem, remove: Set<string>): DockItem | null {
		if (node.Type === "panel") return remove.has(node.Name) ? null : node;
		const original = node.Children ?? [];
		const kept: { child: DockItem; index: number; }[] = [];
		for (let index = 0; index < original.length; index++) {
			const pruned = PrunePanels(original[index]!, remove);
			if (pruned !== null) kept.push({ child: pruned, index });
		}
		if (kept.length === 0) return null;
		if (node.Type === "float") return { ...node, Children: kept.map((entry) => entry.child) };
		if (kept.length === 1) return kept[0]!.child;
		const allWeights = Array.isArray(node.Props["Weights"]) ? (node.Props["Weights"] as number[]) : [];
		const weights = kept.map((entry) => allWeights[entry.index] ?? 1);
		return { ...node, Props: { ...node.Props, Weights: weights }, Children: kept.map((entry) => entry.child) };
	}
	function HasPanel(node: DockItem, name: string): boolean {
		if (node.Name === name) return true;
		return (node.Children ?? []).some((child) => HasPanel(child, name));
	}

	/** Nodes keeps the document's components and the project's documents beside the graph. */
	function AttachNodesSides(tree: DockItem, hasProject: boolean): DockItem {
		const components = DockPanel("hierarchy", "Components");
		const documents = DockPanel("project", "Documents");
		const side = hasProject ? DockSplit("vertical", [components, documents], [1, 1]) : components;
		return DockSplit("horizontal", [side, tree], [1, 4]);
	}

	function DisplayDockTree(dockRoot: DockItem, view: "canvas" | "nodes" | "code", designing: boolean, hasProject: boolean): DockItem {
		const onCanvas = designing && view === "canvas";
		const detailsHidden = view === "code";
		if (onCanvas && !detailsHidden) return dockRoot;
		let tree = CloneDock(dockRoot);
		if (view === "nodes" && designing) {
			tree = PrunePanels(tree, new Set(["palette"]))!;
			if (!HasPanel(tree, "hierarchy")) tree = AttachNodesSides(tree, hasProject);
		} else tree = PrunePanels(tree, new Set(["palette", "hierarchy", "project"])) ?? tree;
		if (detailsHidden) tree = PrunePanels(tree, new Set(["properties"])) ?? tree;
		return tree;
	}

	return { BuildShellTree, DisplayDockTree };
}

/** @deprecated Use EDesignerShellPreset. */
export type { EDesignerShellPreset as ShellPreset };
