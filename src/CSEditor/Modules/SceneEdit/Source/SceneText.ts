// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Json } from "../../Inspector/Source/Expose";

/** One component in a scene fixture. CSharp is the script form of Comp. */
export interface TextComponent {
	Kind: "comp" | "csharp";
	Type: string;
	Props: Record<string, Json>;
}

export interface TextEntity {
	Name: string;
	Position?: [number, number, number];
	/** Recorded box extent. Missing means the viewport may only show a placeholder. */
	Size?: [number, number, number];
	Color?: [number, number, number];
	/** Explicit scene-local id. Absent entities stay on the legacy path. */
	LocalId?: string;
	Components: TextComponent[];
}

export interface TextScene {
	Entities: TextEntity[];
}

export interface SceneRead {
	Scene?: TextScene;
	Error?: string;
}

/**
 * Reads a fixture written with Ent, Comp and CSharp. Anything else is an
 * error and is not rewritten.
 */
export function ReadScene(text: string): SceneRead {
	const entities: TextEntity[] = [];
	const calls = text.matchAll(/\b(Ent|Comp|CSharp)\s*\(/g);
	const tokens = [...calls];
	if (tokens.length === 0) return { Error: "No Ent call was found." };
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index]!;
		if (token[1] !== "Ent") continue;
		const body = Args(text, token.index + token[0].length - 1);
		if (!body) return { Error: "An Ent call is not closed." };
		const entity = ReadEnt(body);
		if (typeof entity === "string") return { Error: entity };
		entities.push(entity);
	}
	if (entities.length === 0) return { Error: "No Ent call was found." };
	const unknown = WithoutEntities(text).replace(/[\s,;]/g, "");
	if (/[A-Za-z_]/.test(unknown)) return { Error: "The scene text has a call this editor does not rewrite." };
	return { Scene: { Entities: entities } };
}

function WithoutEntities(text: string): string {
	let result = "";
	let index = 0;
	for (const token of text.matchAll(/\bEnt\s*\(/g)) {
		result += text.slice(index, token.index);
		const open = token.index + token[0].length - 1;
		const close = CloseAt(text, open);
		if (close < 0) return text;
		index = close + 1;
	}
	return result + text.slice(index);
}

function CloseAt(text: string, open: number): number {
	let depth = 0;
	for (let index = open; index < text.length; index++) {
		if (text[index] === "(") depth++;
		else if (text[index] === ")") {
			depth--;
			if (depth === 0) return index;
		}
	}
	return -1;
}

/** Writes the fixture back. Reading that text returns the same entities. */
export function WriteScene(scene: TextScene): string {
	return scene.Entities.map((entity) => {
		const components = entity.Components.map((component) => {
			const call = component.Kind === "csharp" ? "CSharp" : "Comp";
			return `${call}(${JSON.stringify(component.Type)}, ${JSON.stringify(component.Props)})`;
		}).join(", ");
		const place = Place(entity);
		return `Ent(${JSON.stringify(entity.Name)}, [${components}]${place})`;
	}).join("\n");
}

function Place(entity: TextEntity): string {
	const fields: string[] = [];
	if (entity.Position) fields.push(`position: [${entity.Position.join(", ")}]`);
	if (entity.Size) fields.push(`size: [${entity.Size.join(", ")}]`);
	if (entity.Color) fields.push(`color: [${entity.Color.join(", ")}]`);
	if (entity.LocalId) fields.push(`localEntityId: ${JSON.stringify(entity.LocalId)}`);
	return fields.length === 0 ? "" : `, { ${fields.join(", ")} }`;
}

function LocalIdOf(body: string): string | null {
	const match = /localEntityId\s*:\s*"((?:\\.|[^"\\])*)"/.exec(body);
	if (!match) return null;
	try {
		const value = JSON.parse(`"${match[1]}"`) as string;
		if (!value || value.trim() !== value) return null;
		return value;
	} catch {
		return null;
	}
}

function Triple(body: string, key: string): [number, number, number] | null {
	const match = new RegExp(`${key}\\s*:\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]`).exec(body);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function ReadEnt(body: string): TextEntity | string {
	const name = ReadString(body, 0);
	if (!name) return "An Ent call has no name.";
	const list = body.slice(name.Next).match(/\[(.*)\]/s);
	if (!list) return "An Ent call has no component list.";
	const components: TextComponent[] = [];
	for (const call of list[1]!.matchAll(/\b(Comp|CSharp)\s*\(/g)) {
		const args = Args(list[1]!, call.index + call[0].length - 1);
		if (!args) return "A component call is not closed.";
		const type = ReadString(args, 0);
		if (!type) return "A component call has no type.";
		const props = ReadObject(args.slice(type.Next));
		if (!props) return "A component call has no property object.";
		components.push({ Kind: call[1] === "CSharp" ? "csharp" : "comp", Type: type.Value, Props: props });
	}
	const position = Triple(body, "position");
	const size = Triple(body, "size");
	const color = Triple(body, "color");
	const localId = LocalIdOf(body);
	return {
		Name: name.Value,
		...(position ? { Position: position } : {}),
		...(size ? { Size: size } : {}),
		...(color ? { Color: color } : {}),
		...(localId ? { LocalId: localId } : {}),
		Components: components,
	};
}

function Args(text: string, open: number): string | null {
	let depth = 0;
	for (let index = open; index < text.length; index++) {
		const char = text[index];
		if (char === "(") depth++;
		else if (char === ")") {
			depth--;
			if (depth === 0) return text.slice(open + 1, index);
		}
	}
	return null;
}

function ReadString(text: string, from: number): { Value: string; Next: number; } | null {
	const match = /"((?:\\.|[^"\\])*)"/.exec(text.slice(from));
	if (!match) return null;
	return { Value: JSON.parse(match[0]) as string, Next: from + match.index + match[0].length };
}

function ReadObject(text: string): Record<string, Json> | null {
	const start = text.indexOf("{");
	if (start < 0) return null;
	let depth = 0;
	for (let index = start; index < text.length; index++) {
		if (text[index] === "{") depth++;
		else if (text[index] === "}") {
			depth--;
			if (depth === 0) {
				try { return JSON.parse(text.slice(start, index + 1)) as Record<string, Json>; }
				catch { return null; }
			}
		}
	}
	return null;
}
