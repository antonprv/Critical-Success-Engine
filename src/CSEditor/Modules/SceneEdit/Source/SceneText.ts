// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FInspectorJsonValue } from "../../Inspector/Source/Expose";
import { IsUnitQuaternion } from "./Orientation";

/** One component in a scene fixture. CSharp is the script form of Comp. */
export interface FTextComponent {
	Kind: "comp" | "csharp";
	Type: string;
	Props: Record<string, FInspectorJsonValue>;
	/** Effective authored component basis; absent if unknown. */
	PreviewBasis?: 1 | 2;
}

export interface FTextEntity {
	/** Originates from a map document with explicit render component data. */
	bMapEntity?: boolean;
	/** Undefined retains the legacy implicit identity Transform. */
	bHasTransform?: boolean;
	/** Scene helper that supplies runtime components outside the literal list. */
	Helper?: "StaticBox";
	Name: string;
	/** Parent in the editor session. Position and rotation are local when present. */
	Parent?: string;
	Position?: [number, number, number];
	/** Quaternion x, y, z, w from Entity.Transform.Rotation. */
	Rotation?: [number, number, number, number];
	/** Recorded box extent. Missing means the viewport may only show a placeholder. */
	Size?: [number, number, number];
	/** Per-axis scale in viewport axes. Map entities use 1, 1, 1 when the file omits it. */
	Scale?: [number, number, number];
	Color?: [number, number, number];
	/** Explicit scene-local id. Absent entities stay on the legacy path. */
	LocalId?: string;
	/** Option text the limited reader did not evaluate. */
	Pending?: { Key: string; Text: string; }[];
	Components: FTextComponent[];
}

export interface FTextScene {
	Entities: FTextEntity[];
}

export interface FSceneRead {
	Scene?: FTextScene;
	Error?: string;
}

/**
 * Reads a fixture written with Ent, Comp and CSharp. Anything else is an
 * error and is not rewritten.
 */
export function ReadScene(text: string): FSceneRead {
	const entities: FTextEntity[] = [];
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
export function WriteScene(scene: FTextScene): string {
	return scene.Entities.map((entity) => {
		const components = entity.Components.map((component) => {
			const call = component.Kind === "csharp" ? "CSharp" : "Comp";
			return `${call}(${JSON.stringify(component.Type)}, ${JSON.stringify(component.Props)})`;
		}).join(", ");
		const place = Place(entity);
		return `Ent(${JSON.stringify(entity.Name)}, [${components}]${place})`;
	}).join("\n");
}

function Place(entity: FTextEntity): string {
	const fields: string[] = [];
	if (entity.bHasTransform !== undefined) fields.push(`hasTransform: ${entity.bHasTransform}`);
	if (entity.Position) fields.push(`position: [${entity.Position.join(", ")}]`);
	if (entity.Rotation) fields.push(`rotation: [${entity.Rotation.join(", ")}]`);
	if (entity.Size) fields.push(`size: [${entity.Size.join(", ")}]`);
	if (entity.Color) fields.push(`color: [${entity.Color.join(", ")}]`);
	if (entity.LocalId) fields.push(`localEntityId: ${JSON.stringify(entity.LocalId)}`);
	for (const option of entity.Pending ?? []) fields.push(`${option.Key}: ${option.Text}`);
	return fields.length === 0 ? "" : `, { ${fields.join(", ")} }`;
}

/** Options after the component list. Unknown values stay as source text. */
export function ReadOptions(body: string): {
	bHasTransform?: boolean;
	Position?: [number, number, number];
	Rotation?: [number, number, number, number];
	Size?: [number, number, number];
	Color?: [number, number, number];
	LocalId?: string;
	Pending: { Key: string; Text: string; }[];
} {
	const pending: { Key: string; Text: string; }[] = [];
	const result: {
		bHasTransform?: boolean;
		Position?: [number, number, number];
		Rotation?: [number, number, number, number];
		Size?: [number, number, number];
		Color?: [number, number, number];
		LocalId?: string;
		Pending: { Key: string; Text: string; }[];
	} = { Pending: pending };
	const object = OptionsObject(body);
	if (!object) return result;
	for (const option of TopLevelFields(object)) {
		if (option.Key === "hasTransform" && (option.Text === "true" || option.Text === "false")) {
			result.bHasTransform = option.Text === "true";
			continue;
		}
		if (option.Key === "position" || option.Key === "size" || option.Key === "color") {
			const values = /^\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\s*$/.exec(option.Text);
			if (values) {
				const tripleValue = [Number(values[1]), Number(values[2]), Number(values[3])] as [number, number, number];
				if (option.Key === "position") result.Position = tripleValue;
				else if (option.Key === "size") result.Size = tripleValue;
				else result.Color = tripleValue;
			} else pending.push(option);
			continue;
		}
		if (option.Key === "localEntityId") {
			const id = StringLiteral(option.Text);
			if (id) result.LocalId = id;
			else pending.push(option);
			continue;
		}
		if (option.Key === "rotation") {
			const values = /^\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\s*$/.exec(option.Text);
			if (values) {
				const quaternion = [Number(values[1]), Number(values[2]), Number(values[3]), Number(values[4])];
				if (IsUnitQuaternion(quaternion)) result.Rotation = [quaternion[0], quaternion[1], quaternion[2], quaternion[3]];
				else pending.push(option);
			} else pending.push(option);
			continue;
		}
		pending.push(option);
	}
	return result;
}

function OptionsObject(body: string): string | null {
	let depth = 0;
	let quote = "";
	let listClosed = false;
	for (let index = 0; index < body.length; index++) {
		const char = body[index]!;
		if (quote) {
			if (char === "\\") { index++; continue; }
			if (char === quote) quote = "";
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
		if (char === "[") depth++;
		else if (char === "]") {
			if (depth === 1) listClosed = true;
			depth = Math.max(0, depth - 1);
		} else if (listClosed && depth === 0 && char === "{") {
			const close = CloseBrace(body, index);
			return close < 0 ? null : body.slice(index, close + 1);
		}
	}
	return null;
}

function CloseBrace(text: string, open: number): number {
	let depth = 0;
	let quote = "";
	for (let index = open; index < text.length; index++) {
		const char = text[index]!;
		if (quote) {
			if (char === "\\") { index++; continue; }
			if (char === quote) quote = "";
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
		if (char === "{") depth++;
		else if (char === "}") {
			depth--;
			if (depth === 0) return index;
		}
	}
	return -1;
}

function TopLevelFields(object: string): { Key: string; Text: string; }[] {
	const fields: { Key: string; Text: string; }[] = [];
	let depth = 0;
	let quote = "";
	let key = "";
	let mark = 1;
	for (let index = 1; index < object.length; index++) {
		const char = object[index]!;
		if (quote) {
			if (char === "\\") { index++; continue; }
			if (char === quote) quote = "";
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
		if (char === "{" || char === "[" || char === "(") depth++;
		else if (char === "}" || char === "]" || char === ")") {
			if (depth === 0 && char === "}") {
				if (key) fields.push({ Key: key, Text: object.slice(mark, index).trim() });
			} else depth = Math.max(0, depth - 1);
		} else if (depth === 0 && char === ":") {
			key = object.slice(mark, index).replace(/[{,\s]/g, "");
			mark = index + 1;
		} else if (depth === 0 && char === ",") {
			if (key) fields.push({ Key: key, Text: object.slice(mark, index).trim() });
			key = "";
			mark = index + 1;
		}
	}
	return fields;
}

function StringLiteral(text: string): string | null {
	const match = /^\s*"((?:\\.|[^"\\])*)"\s*$/.exec(text);
	if (!match) return null;
	try {
		const value = JSON.parse(`"${match[1]}"`) as string;
		if (!value || value.trim() !== value) return null;
		return value;
	} catch {
		return null;
	}
}

function ReadEnt(body: string): FTextEntity | string {
	const name = ReadString(body, 0);
	if (!name) return "An Ent call has no name.";
	const list = body.slice(name.Next).match(/\[(.*)\]/s);
	if (!list) return "An Ent call has no component list.";
	const components: FTextComponent[] = [];
	for (const call of list[1]!.matchAll(/\b(Comp|CSharp)\s*\(/g)) {
		const args = Args(list[1]!, call.index + call[0].length - 1);
		if (!args) return "A component call is not closed.";
		const type = ReadString(args, 0);
		if (!type) return "A component call has no type.";
		const props = ReadObject(args.slice(type.Next));
		if (!props) return "A component call has no property object.";
		components.push({ Kind: call[1] === "CSharp" ? "csharp" : "comp", Type: type.Value, Props: props });
	}
	const options = ReadOptions(body);
	return {
		Name: name.Value,
		...(options.bHasTransform !== undefined ? { bHasTransform: options.bHasTransform } : {}),
		...(options.Position ? { Position: options.Position } : {}),
		...(options.Rotation ? { Rotation: options.Rotation } : {}),
		...(options.Size ? { Size: options.Size } : {}),
		...(options.Color ? { Color: options.Color } : {}),
		...(options.LocalId ? { LocalId: options.LocalId } : {}),
		...(options.Pending.length > 0 ? { Pending: options.Pending } : {}),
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

function ReadObject(text: string): Record<string, FInspectorJsonValue> | null {
	const start = text.indexOf("{");
	if (start < 0) return null;
	let depth = 0;
	for (let index = start; index < text.length; index++) {
		if (text[index] === "{") depth++;
		else if (text[index] === "}") {
			depth--;
			if (depth === 0) {
				try { return JSON.parse(text.slice(start, index + 1)) as Record<string, FInspectorJsonValue>; }
				catch { return null; }
			}
		}
	}
	return null;
}

/** @deprecated Use FTextComponent. */
export type { FTextComponent as TextComponent };

/** @deprecated Use FTextEntity. */
export type { FTextEntity as TextEntity };

/** @deprecated Use FTextScene. */
export type { FTextScene as TextScene };

/** @deprecated Use FSceneRead. */
export type { FSceneRead as SceneRead };
