// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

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

/** Names of Ent and StaticBox calls. A template string is not a fixed name. */
export function SceneEntities(source: string): string[] {
	return SceneOutline(source).map((entity) => entity.Name);
}

export interface SceneComponentRef { Kind: "comp" | "csharp"; Type: string; }
export interface SceneEntityRef { Name: string; Components: SceneComponentRef[]; }

/** Entities with the component calls written inside each Ent. StaticBox has none. */
export function SceneOutline(source: string): SceneEntityRef[] {
	const entities: SceneEntityRef[] = [];
	for (const match of source.matchAll(/\b(Ent|StaticBox)\(\s*"((?:\\.|[^"\\])*)"/g)) {
		const name = JSON.parse(`"${match[2]}"`) as string;
		if (match[1] === "StaticBox") {
			entities.push({ Name: name, Components: [] });
			continue;
		}
		const open = source.indexOf("(", match.index ?? 0);
		const body = CallBody(source, open);
		entities.push({ Name: name, Components: body ? ComponentCalls(BracketList(body)) : [] });
	}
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

function ComponentCalls(list: string): SceneComponentRef[] {
	const found: SceneComponentRef[] = [];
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
			if (id) found.push({ Kind: "comp", Type: id[1]! });
		}
		if (depth === 0 && list.startsWith("CSharp(", index)) {
			const id = /^CSharp\(\s*"((?:\\.|[^"\\])*)"/.exec(list.slice(index));
			if (id) found.push({ Kind: "csharp", Type: JSON.parse(`"${id[1]}"`) as string });
		}
		if (char === "(") depth++;
		else if (char === ")") depth--;
	}
	return found;
}

export interface TypeBody { Name: string; Language: "ts" | "csharp"; Text: string; }

/** One class body per class declaration, so the inspector can read its fields. */
export function TypeBodies(source: string, language: "ts" | "csharp"): TypeBody[] {
	const bodies: TypeBody[] = [];
	for (const match of source.matchAll(/class\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
		const name = match[1]!;
		const start = match.index ?? 0;
		const next = source.indexOf("class ", start + 6);
		bodies.push({ Name: name, Language: language, Text: source.slice(start, next < 0 ? source.length : next) });
	}
	return bodies;
}
