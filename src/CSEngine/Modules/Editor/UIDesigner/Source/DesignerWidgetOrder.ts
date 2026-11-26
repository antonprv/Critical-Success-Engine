// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FLayoutNode } from "@cse/ui";

function Contains(node: FLayoutNode, name: string): boolean {
	return node.Name === name || (node.Children ?? []).some((child) => Contains(child, name));
}

export function PlanWidgetMove(node: FLayoutNode | undefined, parent: FLayoutNode | null, container: FLayoutNode | undefined): (() => void) | undefined {
	if (!node || !parent || !container?.Children || Contains(node, container.Name)) return undefined;
	const source = parent.Children!;
	const destination = container.Children;
	return () => {
		source.splice(source.indexOf(node), 1);
		destination.push(node);
	};
}

export function PlanWidgetReorder(parent: FLayoutNode | null, name: string, delta: 1 | -1): (() => void) | undefined {
	if (!parent) return undefined;
	const children = parent.Children!;
	const index = children.findIndex((child) => child.Name === name);
	const target = index + delta;
	if (target < 0 || target >= children.length) return undefined;
	return () => children.splice(target, 0, ...children.splice(index, 1));
}
