// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { IsJson, IsValidProp, type FLayoutNode, type FPropValue, type CSWidgetRegistry } from "@cse/ui";

export function PlanSetProp(node: FLayoutNode | undefined, widgets: CSWidgetRegistry, key: string, value: FPropValue): (() => void) | undefined {
	const widget = node ? widgets.Get(node.Type)! : undefined;
	const definition = widget?.Props.find((prop) => prop.Key === key);
	const valid = definition ? IsValidProp(definition, value) : widget?.OpenProps === true && key !== "" && IsJson(value);
	if (!node || !valid) return undefined;
	return () => { node.Props[key] = value; };
}

export function PlanClearProp(node: FLayoutNode | undefined, widgets: CSWidgetRegistry, key: string): (() => void) | undefined {
	if (!node || !widgets.Get(node.Type)!.OpenProps || !(key in node.Props)) return undefined;
	return () => { delete node.Props[key]; };
}

export function PlanSetSlot(node: FLayoutNode | undefined, parent: FLayoutNode | null, widgets: CSWidgetRegistry, slot: string | null): (() => void) | undefined {
	const slots = parent ? widgets.Get(parent.Type)!.Slots : undefined;
	if (!node || !slots || (slot !== null && !slots.includes(slot) && !slots.some((pattern) => SlotPattern(pattern).test(slot)))) return undefined;
	return () => {
		if (slot === null || slot === "default") delete node.Slot;
		else node.Slot = slot;
	};
}

export function PlanSetDirective(node: FLayoutNode | undefined, key: string, value: FPropValue | undefined): (() => void) | undefined {
	if (!node || !/^[a-z][a-z-]*(:[\w-]+)?(\.[\w-]+)*$/.test(key) || (value !== undefined && !IsJson(value))) return undefined;
	return () => {
		const directives = { ...node.Directives };
		// one entry per directive: another argument or modifiers replace the old ones
		const base = key.split(/[:.]/)[0]!;
		for (const old of Object.keys(directives)) if (old.split(/[:.]/)[0] === base) delete directives[old];
		if (value !== undefined) directives[key] = value;
		if (Object.keys(directives).length) node.Directives = directives;
		else delete node.Directives;
	};
}

/** A slot name Quasar gives as a pattern ("body-cell-[name]"): any name in its place matches. */
function SlotPattern(pattern: string): RegExp {
	return new RegExp(`^${pattern.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\\?\[[^\]]+\\?\]/g, "[\\w-]+")}$`);
}
