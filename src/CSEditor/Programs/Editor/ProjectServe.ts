// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadOptions } from "../../Modules/SceneEdit/Source/SceneText";
import type { EComponentSubsystem } from "../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation.ts";
import type { FManagedComponentMember } from "../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus.ts";

/** Selects a project only when exactly one descriptor is in the project root. */
export function ProjectDescriptorPath(files: readonly string[], selected?: string): string | null {
	const candidates = files.filter((file) => !file.includes("/") && !file.includes("\\") && file.endsWith(".cseproject"));
	if (selected !== undefined) return candidates.includes(selected) ? selected : null;
	return candidates.length === 1 ? candidates[0]! : null;
}

/** Splits a project file list into assets and source. */
export function ClassifyProject(files: readonly string[], name: string): { Name: string; Content: string[]; Source: string[]; } {
	const content: string[] = [];
	const source: string[] = [];
	for (const file of files) {
		const path = file.replaceAll("\\", "/");
		if (path.startsWith("Content/")) content.push(path);
		else if (path.startsWith("Source/")) source.push(path);
	}
	content.sort();
	source.sort();
	return { Name: name, Content: content, Source: source };
}

/** The document title and the names of the widgets directly inside its root. */
export function DocumentWidgets(text: string): { Title: string; Widgets: string[]; } | null {
	try {
		const doc = JSON.parse(text) as { Name?: unknown; Root?: { Children?: { Name?: unknown; }[]; }; };
		if (typeof doc.Name !== "string" || !doc.Name) return null;
		const widgets = (doc.Root?.Children ?? []).flatMap((child) => typeof child.Name === "string" && child.Name ? [child.Name] : []);
		return { Title: doc.Name, Widgets: widgets };
	} catch {
		return null;
	}
}

/** Names of Ent and StaticBox calls. A template string is not a fixed name. */
export function SceneEntities(source: string): string[] {
	return SceneOutline(source).map((entity) => entity.Name);
}

/** A JSON value copied from a scene literal. Expressions such as function calls are left out. */
type FProjectServeJsonValue = null | boolean | number | string | FProjectServeJsonValue[] | { [key: string]: FProjectServeJsonValue; };
export interface FSceneComponentRef { Kind: "comp" | "csharp"; Type: string; Props: Record<string, FProjectServeJsonValue>; }
export interface FSceneEntityRef {
	Name: string;
	Components: FSceneComponentRef[];
	Position?: [number, number, number];
	/** Quaternion x, y, z, w. Absent when the call has no unit rotation. */
	Rotation?: [number, number, number, number];
	/** StaticBox extent. Absent when the call has no size triple. */
	Size?: [number, number, number];
	/** StaticBox color. Absent when the call has no color triple. */
	Color?: [number, number, number];
	/** Explicit localEntityId. An expression is not an id. */
	LocalId?: string;
	Pending?: { Key: string; Text: string; }[];
}

/** Entities with the component calls written inside each Ent. StaticBox has none. */
export function SceneOutline(source: string): FSceneEntityRef[] {
	const entities: FSceneEntityRef[] = [];
	for (const match of source.matchAll(/\b(Ent|StaticBox)\(\s*"((?:\\.|[^"\\])*)"/g)) {
		const name = JSON.parse(`"${match[2]}"`) as string;
		if (match[1] === "StaticBox") {
			const open = source.indexOf("(", match.index ?? 0);
			const body = CallBody(source, open) ?? "";
			const triples = NumberTriples(body);
			const size = triples[0];
			const position = triples[1];
			const color = triples[2];
			entities.push({
				Name: name,
				Components: [],
				...(size ? { Size: size } : {}),
				...(position ? { Position: position } : {}),
				...(color ? { Color: color } : {}),
			});
			continue;
		}
		const open = source.indexOf("(", match.index ?? 0);
		const body = CallBody(source, open);
		const options = body ? ReadOptions(body) : null;
		entities.push({
			Name: name,
			Components: body ? ComponentCalls(BracketList(body)) : [],
			...(options?.Position ? { Position: options.Position } : {}),
			...(options?.Rotation ? { Rotation: options.Rotation } : {}),
			...(options?.Size ? { Size: options.Size } : {}),
			...(options?.Color ? { Color: options.Color } : {}),
			...(options?.LocalId ? { LocalId: options.LocalId } : {}),
			...(options && options.Pending.length > 0 ? { Pending: options.Pending } : {}),
		});
	}
	entities.push(...CoinEntities(source));
	return entities;
}

function CallBody(source: string, open: number): string | null {
	let depth = 0;
	for (let index = open; index < source.length; index++) {
		if (source[index] === "(") depth++;
		else if (source[index] === ")") {
			depth--;
			if (depth === 0) return source.slice(open + 1, index);
		}
	}
	return null;
}

function NumberTriples(text: string): [number, number, number][] {
	const triples: [number, number, number][] = [];
	for (const match of text.matchAll(/\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/g)) {
		triples.push([Number(match[1]), Number(match[2]), Number(match[3])]);
	}
	return triples;
}

function CoinEntities(source: string): FSceneEntityRef[] {
	const start = source.search(/const\s+CoinPositions\b/);
	if (start < 0) return [];
	const equals = source.indexOf("=", start);
	const open = equals < 0 ? -1 : source.indexOf("[", equals);
	if (open < 0) return [];
	let depth = 0;
	let end = -1;
	for (let index = open; index < source.length; index++) {
		if (source[index] === "[") depth++;
		else if (source[index] === "]") {
			depth--;
			if (depth === 0) { end = index; break; }
		}
	}
	if (end < 0) return [];
	return NumberTriples(source.slice(open + 1, end)).map((position, index) => ({
		Name: `Coin ${index + 1}`,
		Components: [],
		Position: position,
	}));
}

function BracketList(body: string): string {
	const start = body.indexOf("[");
	if (start < 0) return "";
	let depth = 0;
	let quote = "";
	for (let index = start; index < body.length; index++) {
		const char = body[index]!;
		if (quote) {
			if (char === "\\") { index++; continue; }
			if (char === quote) quote = "";
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
		if (char === "[") depth++;
		else if (char === "]") {
			depth--;
			if (depth === 0) return body.slice(start + 1, index);
		}
	}
	return "";
}

function ComponentCalls(list: string): FSceneComponentRef[] {
	const found: FSceneComponentRef[] = [];
	let depth = 0;
	let quote = "";
	for (let index = 0; index < list.length; index++) {
		const char = list[index]!;
		if (quote) {
			if (char === "\\") { index++; continue; }
			if (char === quote) quote = "";
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
		if (depth === 0 && list.startsWith("Comp(", index)) {
			const id = /^Comp\(\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(list.slice(index));
			if (id) found.push({ Kind: "comp", Type: id[1]!, Props: LiteralProps(list.slice(index)) });
		}
		if (depth === 0 && list.startsWith("CSharp(", index)) {
			const id = /^CSharp\(\s*"((?:\\.|[^"\\])*)"/.exec(list.slice(index));
			if (id) found.push({ Kind: "csharp", Type: JSON.parse(`"${id[1]}"`) as string, Props: LiteralProps(list.slice(index)) });
		}
		if (char === "(") depth++;
		else if (char === ")") depth--;
	}
	return found;
}

function LiteralProps(call: string): Record<string, FProjectServeJsonValue> {
	const brace = call.indexOf("{");
	if (brace < 0) return {};
	const props: Record<string, FProjectServeJsonValue> = {};
	let index = brace + 1;
	let depth = 1;
	let quote = "";
	let key = "";
	let mark = index;
	const take = (end: number): void => {
		if (!key) return;
		const literal = ReadLiteral(call.slice(mark, end).trim());
		if (literal) props[key] = literal;
		key = "";
	};
	while (index < call.length && depth > 0) {
		const char = call[index]!;
		if (quote) {
			if (char === "\\") { index += 2; continue; }
			if (char === quote) quote = "";
			index++;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; index++; continue; }
		if (char === "{" || char === "[") depth++;
		else if (char === "}" || char === "]") {
			depth--;
			if (depth === 0) take(index);
		} else if (depth === 1 && char === ":") {
			key = call.slice(mark, index).replace(/[{,\s]/g, "");
			mark = index + 1;
		} else if (depth === 1 && char === ",") {
			take(index);
			mark = index + 1;
		}
		index++;
	}
	return props;
}

function ReadLiteral(text: string): FProjectServeJsonValue | null {
	if (text === "true" || text === "false") return text === "true";
	if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
	if (text.startsWith("\"") && text.endsWith("\"")) {
		try { return JSON.parse(text) as string; }
		catch { return null; }
	}
	if (text.startsWith("[") && text.endsWith("]")) {
		const parts = text.slice(1, -1).split(",").map((part) => part.trim()).filter((part) => part.length > 0);
		const values: FProjectServeJsonValue[] = [];
		for (const part of parts) {
			const value = ReadLiteral(part);
			if (value === null) return null;
			values.push(value);
		}
		return values;
	}
	return null;
}

export interface FProjectTypeBody {
	Name: string;
	Language: "ts" | "csharp";
	Text: string;
	DisplayName?: string;
	ScriptAliases?: string[];
	MapKey?: string;
	Icon?: string;
	Subsystem?: EComponentSubsystem;
	UnavailableModule?: string;
	Path?: string;
	Category?: string;
	Selectable?: boolean;
	bCompilerComponent?: true;
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	RenderOwnership?: "Mesh Renderer" | "Material";
	Members?: readonly FManagedComponentMember[];
	ExposedFields?: readonly { Name: string; ExposedName?: string }[];
}

/** One class body per class declaration, so the inspector can read its fields. */
export function TypeBodies(source: string, language: "ts" | "csharp"): FProjectTypeBody[] {
	const declarations = [...source.matchAll(/^((?:[ \t]*(?:@[^\r\n]*|\[[^\r\n]*\])[ \t]*\r?\n)*)[ \t]*(?:(?:export|default|declare|public|internal|private|protected|sealed|partial|static)\s+)*(?:abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/gm)];
	return declarations.map((entry, index) => {
		const attributes = entry[1]!;
		const name = language === "ts"
			? attributes.match(/^[ \t]*@ShowAs\s*\(\s*("(?:\\.|[^"\\])*")\s*\)/m)?.[1]
			: attributes.match(/^[ \t]*\[ShowAs\s*\(\s*("(?:\\.|[^"\\])*")\s*\)\s*\]/m)?.[1];
		const displayName = name ? ReadLiteral(name) : undefined;
		const scriptAliases = language === "csharp"
			? [...attributes.matchAll(/^[ \t]*\[ScriptAlias\s*\(\s*("(?:\\.|[^"\\])*")\s*\)\s*\]/gm)]
				.map((alias) => ReadLiteral(alias[1]!))
				.filter((alias): alias is string => typeof alias === "string" && !!alias && alias === alias.trim() && !alias.includes(","))
			: [];
		return {
			Name: entry[2]!,
			Language: language,
			Text: source.slice(entry.index, declarations[index + 1]?.index),
			...(typeof displayName === "string" && displayName.trim() ? { DisplayName: displayName.trim() } : {}),
			...(scriptAliases.length ? { ScriptAliases: scriptAliases } : {}),
		};
	});
}

/** @deprecated Use FSceneComponentRef. */
export type { FSceneComponentRef as SceneComponentRef };

/** @deprecated Use FSceneEntityRef. */
export type { FSceneEntityRef as SceneEntityRef };

/** @deprecated Use FProjectTypeBody. */
export type { FProjectTypeBody as TypeBody };
