// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FLayoutNode, CSWidgetRegistry } from "@cse/ui";

export function AllocateWidgetName(type: string, widgets: CSWidgetRegistry, used: Set<string>): string {
	const prefix = widgets.Get(type)!.Label.split(" ").map((word) => word[0]!.toUpperCase() + word.slice(1)).join("");
	let index = 1;
	while (used.has(`${prefix}${index}`)) index++;
	const name = `${prefix}${index}`;
	used.add(name);
	return name;
}

export function DuplicateWidget(node: FLayoutNode, widgets: CSWidgetRegistry, used: Set<string>, offset: number): FLayoutNode {
	const copy = JSON.parse(JSON.stringify(node)) as FLayoutNode;
	const rename = (item: FLayoutNode): void => {
		item.Name = AllocateWidgetName(item.Type, widgets, used);
		item.Children?.forEach(rename);
	};
	rename(copy);
	copy.X += offset;
	copy.Y += offset;
	return copy;
}
