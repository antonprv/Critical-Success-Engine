// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { TextComponent, TextEntity } from "./SceneText";

export interface ComponentKind {
	Name: string;
	Language: "ts" | "csharp";
}

/** Classes that extend the engine component. A class that does not is absent. */
export function ComponentCatalog(typescript: string, csharp: string): ComponentKind[] {
	const kinds: ComponentKind[] = [];
	for (const match of typescript.matchAll(/class\s+([A-Za-z_][A-Za-z0-9_]*)\s+extends\s+Component\b/g)) {
		kinds.push({ Name: match[1]!, Language: "ts" });
	}
	for (const match of csharp.matchAll(/class\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*Component\b/g)) {
		kinds.push({ Name: match[1]!, Language: "csharp" });
	}
	return kinds;
}

export interface AddResult {
	Entity?: TextEntity;
	Error?: string;
}

/** Adds a catalog component to an entity. A name that is not in the catalog is refused. */
export function AddComponent(entity: TextEntity, catalog: readonly ComponentKind[], name: string): AddResult {
	const kind = catalog.find((entry) => entry.Name === name);
	if (!kind) return { Error: `${name} does not inherit a component, so it was not added.` };
	const component: TextComponent = {
		Kind: kind.Language === "csharp" ? "csharp" : "comp",
		Type: name,
		Props: {},
	};
	return { Entity: { ...entity, Components: [...entity.Components, component] } };
}
