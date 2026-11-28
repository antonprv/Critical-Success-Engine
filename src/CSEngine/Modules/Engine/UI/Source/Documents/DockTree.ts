// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A split or a panel in a docking tree. Layout nodes are docking items. */
export interface FDockItem {
	Name: string;
	Type: string;
	Props: Record<string, unknown>;
	Children?: FDockItem[];
}

/** Where a dragged panel lands inside the pane under the pointer. */
export type FDockZone = "left" | "right" | "top" | "bottom" | "center";

export interface FDockPlace { parent: FDockItem; index: number; node: FDockItem; }

/** The pane rectangle the pointer is over, as a share of that pane. */
export function PreviewShare(zone: FDockZone): { x: number; y: number; w: number; h: number; } {
	if (zone === "left") return { x: 0, y: 0, w: 0.5, h: 1 };
	if (zone === "right") return { x: 0.5, y: 0, w: 0.5, h: 1 };
	if (zone === "top") return { x: 0, y: 0, w: 1, h: 0.5 };
	if (zone === "bottom") return { x: 0, y: 0.5, w: 1, h: 0.5 };
	return { x: 0.12, y: 0.12, w: 0.76, h: 0.76 };
}

/** The landing zone for a pointer inside a pane. A pane with no size is the centre. */
export function ZoneOf(x: number, y: number, width: number, height: number): FDockZone {
	if (width <= 0 || height <= 0) return "center";
	const across = x / width;
	const down = y / height;
	const edge = 0.28;
	if (across < edge) return "left";
	if (across > 1 - edge) return "right";
	if (down < edge) return "top";
	if (down > 1 - edge) return "bottom";
	return "center";
}

/** The panel or split named `name`, and the child list it sits in. */
export function Locate(root: FDockItem, name: string): FDockPlace | null {
	let found: FDockPlace | null = null;
	const walk = (node: FDockItem, parent: FDockItem | null): void => {
		if (found) return;
		if (parent) {
			const index = parent.Children!.indexOf(node);
			if (node.Name === name) found = { parent, index, node };
		}
		for (const child of node.Children ?? []) walk(child, node);
	};
	walk(root, null);
	return found;
}

function Contains(node: FDockItem, name: string): boolean {
	if (node.Name === name) return true;
	return (node.Children ?? []).some((child) => Contains(child, name));
}

function Weights(item: FDockItem): number[] {
	const raw = item.Props["Weights"];
	return Array.isArray(raw) ? raw.filter((value): value is number => typeof value === "number") : [];
}

/**
 * Moves `source` so it splits the pane `target` on `zone`. A split that is left with one child
 * gives that child its place. Returns the new split, or null when the drop is not allowed.
 */
export function PlaceDock(root: FDockItem, sourceName: string, targetName: string, zone: FDockZone, name: string): FDockItem | null {
	if (sourceName === targetName) return null;
	const sourceAt = Locate(root, sourceName);
	const targetAt = Locate(root, targetName);
	if (!sourceAt || !targetAt) return null;
	if (Contains(sourceAt.node, targetName)) return null;
	const source = sourceAt.parent.Children!.splice(sourceAt.index, 1)[0]!;
	const weights = Weights(sourceAt.parent);
	if (weights.length > sourceAt.index) {
		weights.splice(sourceAt.index, 1);
		sourceAt.parent.Props["Weights"] = weights;
	}
	Collapse(root, sourceAt.parent);
	const targetNow = Locate(root, targetName);
	if (!targetNow) return null;
	const axis = zone === "top" || zone === "bottom" ? "vertical" : "horizontal";
	const before = zone === "left" || zone === "top";
	const wrap: FDockItem = {
		Name: name,
		Type: "split",
		Props: { Axis: axis, Weights: [1, 1] },
		Children: before ? [source, targetNow.node] : [targetNow.node, source],
	};
	targetNow.parent.Children![targetNow.index] = wrap;
	return wrap;
}

/** Takes a panel out of the tree. A split left with one child gives that child its place. */
export function RemoveDock(root: FDockItem, name: string): boolean {
	const place = Locate(root, name);
	if (!place) return false;
	place.parent.Children!.splice(place.index, 1);
	const weights = Weights(place.parent);
	if (weights.length > place.index) {
		weights.splice(place.index, 1);
		place.parent.Props["Weights"] = weights;
	}
	Collapse(root, place.parent);
	return true;
}

/** A split of one child is just that child. The root is kept even when it is a split. */
export function Collapse(root: FDockItem, split: FDockItem): void {
	if (split === root || split.Type !== "split" || (split.Children?.length ?? 0) !== 1) return;
	const place = Locate(root, split.Name);
	if (!place) return;
	const only = split.Children![0]!;
	place.parent.Children![place.index] = only;
	const weights = Weights(place.parent);
	if (weights.length > place.index) {
		weights[place.index] = weights[place.index]! + (Weights(split)[0] ?? 1);
		place.parent.Props["Weights"] = weights;
	}
}

/** @deprecated Use FDockItem. */
export type { FDockItem as DockItem };

/** @deprecated Use FDockZone. */
export type { FDockZone as DockZone };

/** @deprecated Use FDockPlace. */
export type { FDockPlace as DockPlace };
