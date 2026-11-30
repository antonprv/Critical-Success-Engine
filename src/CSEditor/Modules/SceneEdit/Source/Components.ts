// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FTextComponent, FTextEntity } from "./SceneText";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";

export interface FSceneComponentKind {
	Name: string;
	Language: "ts" | "csharp";
	DisplayName?: string;
	bRequiresTransform?: false;
}

export function ComponentExportAliases(source: string): [string, string][] {
	return [...source.matchAll(/\bexport\s*\{([^{}]*)\}/g)].flatMap(([, names]) =>
		[...names!.matchAll(/(?:^|,)\s*(\w+)\s+as\s+(\w+)\s*(?=,|$)/g)]
			.map(([, component, alias]) => [component!, alias!] as [string, string]));
}

/** Classes that extend the engine component. A class that does not is absent. */
export function ComponentCatalog(typescript: string, csharp: string): FSceneComponentKind[] {
	const collect = (text: string, language: FSceneComponentKind["Language"], declaration: RegExp): FSceneComponentKind[] => {
		const classes = [...text.matchAll(declaration)];
		const aliases = language === "ts" ? ComponentExportAliases(text) : [];
		const known = new Set(language === "csharp" ? ["Component", "CScriptComponent"] : ["Component", "CComponent"]);
		for (let previous = 0; previous !== known.size;) {
			previous = known.size;
			for (const entry of classes) {
				if (known.has(entry[3]!)) known.add(entry[2]!);
			}
			for (const [source, alias] of aliases) {
				if (known.has(source)) known.add(alias);
			}
		}
		return classes.filter((entry) => !entry[1] && known.has(entry[3]!))
			.map((entry) => ({ Name: entry[2]!, Language: language }));
	};
	return [
		...collect(typescript, "ts", /\b(abstract\s+)?class\s+(\w+)(?:<[^>]*>)?\s+extends\s+(\w+)\b/g),
		...collect(csharp, "csharp", /\b(abstract\s+)?class\s+(\w+)(?:<[^>]*>)?\s*:\s*(\w+)\b/g),
	];
}

export type FSceneComponentAddResult =
	| { Entity: FTextEntity; Error?: never }
	| { Entity?: never; Error: string };

/** These components currently share a single entity-owned runtime render resource. */
export function ComponentOwnershipConflict(entity: FTextEntity, kind: FSceneComponentKind): string | undefined {
	if (kind.Language !== "ts") return undefined;
	const owner = DefaultComponentDisplayName(kind.Name);
	if (owner !== "Mesh Renderer" && owner !== "Material") return undefined;
	const existing = entity.Components.some(component => component.Kind === "comp"
		&& (DefaultComponentDisplayName(component.Type) === owner || component.Type === kind.DisplayName));
	return existing ? `This entity already has ${owner}.` : undefined;
}

/** Adds a catalog component to an entity. A name that is not in the catalog is refused. */
export function AddComponent(entity: FTextEntity, catalog: readonly FSceneComponentKind[], name: string): FSceneComponentAddResult {
	const kind = catalog.find((entry) => entry.Name === name);
	if (!kind) return { Error: `${name} does not inherit a component, so it was not added.` };
	if (entity.bHasTransform === false && kind.bRequiresTransform !== false) return { Error: `${name} requires Transform.` };
	const conflict = ComponentOwnershipConflict(entity, kind);
	if (conflict) return { Error: conflict };
	const component: FTextComponent = {
		Kind: kind.Language === "csharp" ? "csharp" : "comp",
		Type: entity.bMapEntity && kind.Language === "ts"
			? kind.DisplayName ?? DefaultComponentDisplayName(name) : name,
		Props: {},
	};
	return { Entity: { ...entity, Components: [...entity.Components, component] } };
}

/** @deprecated Use FSceneComponentKind. */
export type { FSceneComponentKind as ComponentKind };

/** @deprecated Use FSceneComponentAddResult. */
export type { FSceneComponentAddResult as AddResult };
