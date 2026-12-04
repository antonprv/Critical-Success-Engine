// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FTextComponent, FTextEntity } from "./SceneText";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import type { EComponentSubsystem } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";

export interface FSceneComponentKind {
	Name: string;
	Language: "ts" | "csharp";
	DisplayName?: string;
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	RenderOwnership?: "Mesh Renderer" | "Material";
	MapKey?: string;
	ScriptAliases?: readonly string[];
	Icon?: string;
	Subsystem?: EComponentSubsystem;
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

/** Matches authored TS keys without confusing them with a managed script of the same name. */
export function MatchesComponentKind(component: FTextComponent, kind: FSceneComponentKind): boolean {
	const key = kind.MapKey ?? kind.Name;
	const legacy = DefaultComponentDisplayName(key);
	return component.Kind === "comp" && kind.Language === "ts" &&
		[ kind.Name, kind.MapKey, legacy, kind.DisplayName, ...(kind.ScriptAliases ?? []) ].includes(component.Type);
}

/** Exact authoring metadata indexed by serialized TypeScript keys; null is ambiguous. */
export type TRenderComponentSources = ReadonlyMap<string, (Pick<FSceneComponentKind, "Language" | "RenderOwnership"> & {
	bAuthoredCollisionBody?: true;
	bCompilerComponent?: true;
	Selectable?: boolean;
	UnavailableModule?: string;
}) | null>;

/** Compiler declarations are authoritative; legacy built-in keys retain their original meaning. */
export function RenderOwnershipOf(component: FTextComponent, sources?: TRenderComponentSources): FSceneComponentKind["RenderOwnership"] {
	if (component.Kind !== "comp") return undefined;
	const source = sources?.get(component.Type);
	if (source === null || source?.Language === "csharp") return undefined;
	if (source?.bCompilerComponent) return source.Selectable === false || source.UnavailableModule ? undefined : source.RenderOwnership;
	if (source?.RenderOwnership) return source.RenderOwnership;
	const name = DefaultComponentDisplayName(component.Type);
	return name === "Mesh Renderer" || name === "Material" ? name : undefined;
}

/** Legacy Inspector addresses contain Type but not the script language. */
export function HasAmbiguousComponentAddress(entity: FTextEntity, type: string): boolean {
	return entity.Components.some(component => component.Type === type && component.Kind === "comp")
		&& entity.Components.some(component => component.Type === type && component.Kind === "csharp");
}

/** These components currently share single entity-owned runtime resources. */
export function ComponentOwnershipConflict(entity: FTextEntity, kind: FSceneComponentKind, catalog: readonly FSceneComponentKind[] = [kind]): string | undefined {
	if (kind.Language !== "ts") return undefined;
	if (kind.bOwnsPhysicsBody) {
		const existing = entity.Components.find(component => catalog.some(candidate =>
			candidate.bOwnsPhysicsBody && MatchesComponentKind(component, candidate)));
		if (existing) return `This entity already has a physics body (${existing.Type}).`;
	}
	const owner = kind.RenderOwnership ?? DefaultComponentDisplayName(kind.Name);
	if (owner !== "Mesh Renderer" && owner !== "Material") return undefined;
	const existing = entity.Components.some(component => component.Kind === "comp"
		&& (DefaultComponentDisplayName(component.Type) === owner
			|| component.Type === kind.DisplayName
			|| catalog.some(candidate => candidate.RenderOwnership === owner && MatchesComponentKind(component, candidate))));
	return existing ? `This entity already has ${owner}.` : undefined;
}

/** Adds a catalog component to an entity. A name that is not in the catalog is refused. */
export function AddComponent(entity: FTextEntity, catalog: readonly FSceneComponentKind[], name: string): FSceneComponentAddResult {
	const kind = catalog.find((entry) => entry.Name === name);
	if (!kind) return { Error: `${name} does not inherit a component, so it was not added.` };
	if (entity.bHasTransform === false && kind.bRequiresTransform !== false) return { Error: `${name} requires Transform.` };
	const conflict = ComponentOwnershipConflict(entity, kind, catalog);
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
