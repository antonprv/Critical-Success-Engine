// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import ts from "typescript";
import type { FInspectorJsonValue } from "../../Inspector/Source/Expose";
import { IsUnitQuaternion } from "./Orientation";
import { EditorModelUrl } from "./EditorModel";
import type { FTextComponent, FTextEntity } from "./SceneText";
import { FQuat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { FVec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import {
	BlenderToLegacyExtents, BlenderToLegacyRotation, BlenderToLegacyVector,
	LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";

interface FSceneSourceEntry { Call: ts.CallExpression; Entity: FTextEntity; Components: ts.CallExpression[]; Blender: boolean; }
interface FSceneSourcePatch { Start: number; End: number; Text: string; }

/** Static scene data for inspection. No project code is executed. */
export function ReadSceneSource(text: string): { Entities: FTextEntity[]; } | { Error: string; } {
	try { return { Entities: Entries(text).map((entry) => entry.Entity) }; }
	catch (error) { return { Error: (error as Error).message }; }
}

/**
 * The string id of the single scene manifest.
 * Missing, repeated, or non-literal ids cannot be checked against a live game.
 */
export function ReadManifestId(text: string): string | null {
	const source = ts.createSourceFile("scene.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const ids: (string | null)[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isObjectLiteralExpression(node)) {
			let hasEntities = false;
			let id: string | null = null;
			let idCount = 0;
			for (const prop of node.properties) {
				if (!ts.isPropertyAssignment(prop) || !prop.name) continue;
				const key = Key(prop.name);
				if (key === "entities" && ts.isArrayLiteralExpression(prop.initializer)) hasEntities = true;
				if (key === "id") {
					idCount++;
					id = ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer) ? prop.initializer.text : null;
				}
			}
			if (hasEntities) ids.push(idCount === 1 ? id : null);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return ids.length === 1 ? ids[0] ?? null : null;
}

/** Patches editable literals in place, preserving the rest of the TypeScript source. */
export function PatchSceneSource(text: string, current: unknown): { Text: string; } | { Error: string; } {
	try {
		const entries = Entries(text);
		if (!Array.isArray(current) || current.length < entries.length) throw new Error("Save entity creation or deletion in Code until scene structure editing is connected.");
		const changes: FSceneSourcePatch[] = [];
		for (const [index, entry] of entries.entries()) {
			const next = current[index] as FTextEntity;
			const before = entry.Entity;
			if (next?.Parent) throw new Error("Scene hierarchy is available in the editor session only.");
			if (!next || next.Name !== before.Name || next.LocalId !== before.LocalId || !Array.isArray(next.Components)
				|| next.Components.length !== before.Components.length || !Equal(next.Pending, before.Pending)) {
				throw new Error("Save entity structure changes in Code until scene structure editing is connected.");
			}
			if (next.bHasTransform !== before.bHasTransform) throw new Error("Change Transform presence in Code.");
			if (next.bHasTransform === false && (next.Position !== undefined || next.Rotation !== undefined || next.Scale !== undefined)) {
				throw new Error("An entity without Transform cannot contain a pose.");
			}
			const fields: Record<string, FInspectorJsonValue> = {};
			for (const [key, field, count] of [["Position", "position", 3], ["Rotation", "rotation", 4], ["Size", "size", 3], ["Color", "color", 3]] as const) {
				const value = next[key];
				if (Equal(value, before[key])) continue;
				if (!Array.isArray(value) || value.length !== count || !value.every((n) => typeof n === "number" && Number.isFinite(n))) throw new Error("A transform or shape value is invalid.");
				if (key === "Rotation" && !IsUnitQuaternion(value)) throw new Error("Rotation must be a unit quaternion.");
				fields[field] = entry.Blender ? SerializeBlenderField(key, next) : value;
			}
			if (entry.Call.expression.getText() === "StaticBox") {
				for (const [key, value] of Object.entries(fields)) {
					if (key === "rotation") { PatchObject(changes, entry.Call, 4, { rotation: value }); continue; }
					const slot = ({ size: 1, position: 2, color: 3 } as Record<string, number>)[key];
					const node = slot === undefined ? undefined : entry.Call.arguments[slot];
					if (!node || Literal(node) === undefined) throw new Error("That helper value is an expression. Edit it in Code.");
					Replace(changes, node, Expression(value));
				}
			} else if (Object.keys(fields).length) PatchObject(changes, entry.Call, 2, fields);
			for (const [componentIndex, component] of before.Components.entries()) {
				const updated = next.Components[componentIndex];
				if (!updated || updated.Kind !== component.Kind || updated.Type !== component.Type || !IsRecord(updated.Props)) throw new Error("Save component structure changes in Code until scene structure editing is connected.");
				const props: Record<string, FInspectorJsonValue> = {};
				for (const key of Object.keys(component.Props)) {
					if (!Object.hasOwn(updated.Props, key)) throw new Error("Removing a field is not supported by this source editor.");
				}
				for (const [key, value] of Object.entries(updated.Props)) {
					if (!Equal(value, component.Props[key])) { Expression(value); props[key] = value; }
				}
				if (Object.keys(props).length) PatchObject(changes, entry.Components[componentIndex]!, 1, props);
			}
		}
		changes.sort((a, b) => b.Start - a.Start);
		let result = text;
		let boundary = text.length;
		for (const change of changes) {
			if (change.End > boundary) throw new Error("Overlapping scene expressions must be edited in Code.");
			result = result.slice(0, change.Start) + change.Text + result.slice(change.End);
			boundary = change.Start;
		}
		for (const entity of current.slice(entries.length)) result = AppendModel(result, entity);
		Entries(result);
		return { Text: result };
	} catch (error) { return { Error: (error as Error).message }; }
}

/** Appends a literal model to one unambiguous scene. */
function AppendModel(text: string, value: unknown): string {
	const entity = value as FTextEntity;
	if (!entity || typeof entity.Name !== "string" || !entity.Name.trim() || entity.Parent || entity.LocalId || entity.Pending || entity.Size || entity.Color
		|| (entity.Rotation && !IsUnitQuaternion(entity.Rotation))
		|| !Triple(entity.Position) || !Array.isArray(entity.Components) || entity.Components.length !== 1) throw new Error("That model cannot be added safely. Edit the scene in Code.");
	const component = entity.Components[0];
	const mesh = component?.Props.Mesh;
	if (component?.Kind !== "comp" || component.Type !== "MeshRenderer" || Object.keys(component.Props).length !== 1 || !IsRecord(mesh)
		|| mesh.shape !== 5 || typeof mesh.rootUrl !== "string" || typeof mesh.sceneFilename !== "string" || Object.keys(mesh).length !== 3
		|| /[\\/]/.test(mesh.sceneFilename) || !EditorModelUrl(mesh.rootUrl, mesh.sceneFilename)) throw new Error("That model reference is not supported. Edit the scene in Code.");
	const source = ts.createSourceFile("scene.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const imports = new Map<string, Set<string>>();
	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings)) continue;
		const names = imports.get(statement.moduleSpecifier.text) ?? new Set<string>();
		for (const item of bindings.elements) if (!item.isTypeOnly && !item.propertyName) names.add(item.name.text);
		imports.set(statement.moduleSpecifier.text, names);
	}
	const core = imports.get("@cse/core/Engine/Core/EntityManifest");
	const render = imports.get("@cse/core/Engine/Components/MeshRenderer");
	const missingCore = ["Ent", "Comp"].filter((name) => !core?.has(name));
	const missingRender = render?.has("MeshRenderer") ? [] : ["MeshRenderer"];
	const missing = new Set([...missingCore, ...missingRender]);
	const used = new Set<string>();
	const collect = (node: ts.Node): void => { if (ts.isIdentifier(node) && missing.has(node.text)) used.add(node.text); ts.forEachChild(node, collect); };
	collect(source);
	if (used.size) throw new Error("A required model import conflicts with an existing name. Edit the scene in Code.");
	const arrays: ts.ArrayLiteralExpression[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isObjectLiteralExpression(node)) for (const prop of node.properties) {
			if (ts.isPropertyAssignment(prop) && Key(prop.name) === "entities" && ts.isArrayLiteralExpression(prop.initializer)) arrays.push(prop.initializer);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	const array = arrays[0];
	if (arrays.length !== 1 || !array || array.elements.some((item) => !ts.isCallExpression(item) || !ts.isIdentifier(item.expression) || !["Ent", "StaticBox"].includes(item.expression.text))
		|| array.elements.length !== Entries(text).length) throw new Error("That scene structure cannot be edited safely. Use Code.");
	const position = LegacyToBlenderVector(entity.Position);
	const rotation = entity.Rotation ? `, rotation: ${Expression(LegacyToBlenderRotation(entity.Rotation))}` : "";
	const model = `Ent(${JSON.stringify(entity.Name)}, [Comp(MeshRenderer, { Mesh: ${Expression(mesh)} })], { coordinateVersion: 2, position: ${Expression(position)}${rotation} })`;
	const prefix = array.elements.length && !array.elements.hasTrailingComma ? "," : "";
	let result = text.slice(0, array.end - 1) + `${prefix}\n  ${model},\n` + text.slice(array.end - 1);
	if (missing.size) {
		const additions = [missingCore.length ? `import { ${missingCore.join(", ")} } from "@cse/core/Engine/Core/EntityManifest";` : "",
			missingRender.length ? 'import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";' : ""].filter(Boolean).join("\n");
		const lastImport = source.statements.filter(ts.isImportDeclaration).at(-1);
		const insertion = lastImport ? lastImport.end : source.statements[0]?.getStart(source) ?? 0;
		result = result.slice(0, insertion) + (lastImport ? "\n" : "") + additions + "\n" + result.slice(insertion);
	}
	return result;
}

function Entries(text: string): FSceneSourceEntry[] {
	const diagnostics = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ESNext }, reportDiagnostics: true }).diagnostics ?? [];
	if (diagnostics.some((item) => item.category === ts.DiagnosticCategory.Error)) throw new Error("The scene contains TypeScript syntax errors. Fix them in Code before editing the scene.");
	const source = ts.createSourceFile("scene.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const entries: FSceneSourceEntry[] = [];
	const names = new Set<string>();
	const visit = (node: ts.Node, blender: boolean): void => {
		if (ts.isObjectLiteralExpression(node)) {
			const manifest = node.properties.some((prop) => prop.name && Key(prop.name) === "entities");
			if (manifest && node.properties.some((prop) => ts.isSpreadAssignment(prop) || prop.name && Key(prop.name) === undefined)) {
				throw new Error("Scene properties may hide coordinateVersion. Edit them in Code.");
			}
			const versions = manifest ? node.properties.filter((prop) => prop.name && Key(prop.name) === "coordinateVersion") : [];
			if (versions.length > 1) throw new Error("Scene coordinateVersion must occur only once.");
			const version = versions[0];
			if (version) {
				const value = ts.isPropertyAssignment(version) && Literal(version.initializer);
				if (value !== 1 && value !== 2) throw new Error("Scene coordinateVersion must be the literal 1 or 2.");
				blender = value === 2;
			}
		}
		if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["Ent", "StaticBox"].includes(node.expression.text)) {
			const componentBlender = blender;
			const name = node.arguments[0];
			if (name && ts.isStringLiteral(name)) {
				if (node.expression.text === "Ent") {
					const options = node.arguments[2];
					if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some((prop) => ts.isSpreadAssignment(prop) || prop.name && Key(prop.name) === undefined))) {
						throw new Error("Entity options may hide coordinateVersion. Edit them in Code.");
					}
					if (options && ts.isObjectLiteralExpression(options)) {
						const versions = options.properties.filter((prop) => prop.name && Key(prop.name) === "coordinateVersion");
						if (versions.length > 1) throw new Error("Entity coordinateVersion must occur only once.");
						if (versions.length) {
							const version = versions[0]!;
							const value = ts.isPropertyAssignment(version) && Literal(version.initializer);
							if (value !== 1 && value !== 2) throw new Error("Entity coordinateVersion must be the literal 1 or 2.");
							blender = value === 2;
						}
					}
				}
				if (names.has(name.text)) throw new Error("This scene has duplicate entity names. Use Code until selection by entity ID is connected.");
				names.add(name.text);
				const entry: FSceneSourceEntry = { Call: node, Entity: { Name: name.text, Components: [] }, Components: [], Blender: blender };
				if (node.expression.text === "StaticBox") {
					entry.Entity.Helper = "StaticBox";
					for (const [key, slot] of [["Size", 1], ["Position", 2], ["Color", 3]] as const) {
						const value = node.arguments[slot] && Literal(node.arguments[slot]!);
						if (Triple(value)) entry.Entity[key] = value;
					}
					const options = node.arguments[4];
					if (options) {
						const values = Literal(options);
						if (IsRecord(values)) {
							const { rotation, rotationX, rotationY } = values;
							if (Array.isArray(rotation) && rotation.every((item) => typeof item === "number") && IsUnitQuaternion(rotation)) {
								entry.Entity.Rotation = [rotation[0], rotation[1], rotation[2], rotation[3]];
							}
							else if (rotation === undefined && (rotationX === undefined || typeof rotationX === "number") && (rotationY === undefined || typeof rotationY === "number")) {
								if (rotationX !== undefined || rotationY !== undefined) {
									entry.Entity.Rotation = FQuat.FromAxisAngle(FVec3.LegacyUp(), rotationY ?? 0).Mul(FQuat.FromAxisAngle(FVec3.Right(), rotationX ?? 0)).ToTuple();
								}
							} else entry.Entity.Pending = [{ Key: "rotation", Text: options.getText(source) }];
						} else entry.Entity.Pending = [{ Key: "rotation", Text: options.getText(source) }];
					}
				} else {
					const list = node.arguments[1];
					if (list && ts.isArrayLiteralExpression(list)) for (const item of list.elements) {
						if (!ts.isCallExpression(item) || !ts.isIdentifier(item.expression)) continue;
						const type = item.arguments[0];
						const kind = item.expression.text;
						if (!type || !(kind === "Comp" && ts.isIdentifier(type)) && !(kind === "CSharp" && ts.isStringLiteral(type))) continue;
						const component: FTextComponent = { Kind: kind === "Comp" ? "comp" : "csharp", Type: (type as ts.Identifier | ts.StringLiteral).text, Props: {} };
						const props = item.arguments[1];
						if (props && ts.isObjectLiteralExpression(props)) for (const prop of props.properties) {
							if (!ts.isPropertyAssignment(prop)) continue;
							const key = Key(prop.name);
							const value = Literal(prop.initializer);
							if (key !== undefined && value !== undefined) Object.defineProperty(component.Props, key, { value, enumerable: true, writable: true, configurable: true });
						}
						if (component.Type === "MeshRenderer") {
							const options = item.arguments[2];
							let basis: boolean | undefined = componentBlender;
							if (options) {
								if (!ts.isObjectLiteralExpression(options) || options.properties.some((p) => ts.isSpreadAssignment(p) || p.name && Key(p.name) === undefined)) basis = undefined;
								else {
									const versions = options.properties.filter((p) => p.name && Key(p.name) === "coordinateVersion");
									if (versions.length > 1) basis = undefined;
									else if (versions.length) {
										const version = versions[0]!;
										const value = ts.isPropertyAssignment(version) && Literal(version.initializer);
										basis = value === 1 ? false : value === 2 ? true : undefined;
									}
								}
							}
							const previewMesh = component.Props.Mesh;
							if (basis !== undefined && previewMesh && typeof previewMesh === "object" && !Array.isArray(previewMesh) && previewMesh.shape === 4) component.PreviewBasis = basis ? 2 : 1;
						}
						entry.Entity.Components.push(component);
						entry.Components.push(item);
					}
					const options = node.arguments[2];
					if (options && ts.isObjectLiteralExpression(options)) for (const prop of options.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const key = Key(prop.name);
						if (!key) continue;
						const value = Literal(prop.initializer);
						if (key === "hasTransform") {
							if (typeof value !== "boolean" || entry.Entity.bHasTransform !== undefined) throw new Error("Entity hasTransform must occur once as a literal boolean.");
							entry.Entity.bHasTransform = value;
						} else if (key === "position" && Triple(value)) entry.Entity.Position = value;
						else if (key === "rotation" && Array.isArray(value) && value.length === 4 && value.every((item) => typeof item === "number") && IsUnitQuaternion(value)) entry.Entity.Rotation = value as [number, number, number, number];
						else if (key === "localEntityId" && typeof value === "string") entry.Entity.LocalId = value;
						else if (key === "coordinateVersion") continue;
						else (entry.Entity.Pending ??= []).push({ Key: key, Text: prop.initializer.getText(source) });
					}
				}
				if (entry.Entity.bHasTransform === false && (entry.Entity.Position !== undefined || entry.Entity.Rotation !== undefined
					|| entry.Entity.Pending?.some(field => ["position", "rotation", "scale"].includes(field.Key)))) {
					throw new Error("An entity without Transform cannot contain a pose.");
				}
				if (blender) {
					const entity = entry.Entity;
					if (entity.Position) entity.Position = BlenderToLegacyVector(entity.Position);
					if (entity.Rotation) entity.Rotation = BlenderToLegacyRotation(entity.Rotation);
					if (entity.Size) entity.Size = BlenderToLegacyExtents(entity.Size);
				}
				entries.push(entry);
				return;
			}
		}
		ts.forEachChild(node, (child) => visit(child, blender));
	};
	visit(source, false);
	return entries;
}

function SerializeBlenderField(key: "Position" | "Rotation" | "Size" | "Color", entity: FTextEntity): FInspectorJsonValue {
	switch (key) {
		case "Position": return LegacyToBlenderVector(entity.Position!);
		case "Rotation": return LegacyToBlenderRotation(entity.Rotation!);
		case "Size": return BlenderToLegacyExtents(entity.Size!);
		case "Color": return entity.Color!;
	}
}

function PatchObject(changes: FSceneSourcePatch[], call: ts.CallExpression, slot: number, values: Record<string, FInspectorJsonValue>): void {
	const object = call.arguments[slot];
	if (object && !ts.isObjectLiteralExpression(object)) throw new Error("That value is an expression. Edit it in Code.");
	if (object?.properties.some(ts.isSpreadAssignment)) throw new Error("That object uses a spread expression. Edit it in Code.");
	const additions: string[] = [];
	for (const [key, value] of Object.entries(values)) {
		const matches = object?.properties.filter((prop) => prop.name && Key(prop.name) === key) ?? [];
		if (matches.length > 1) throw new Error("That object has duplicate fields. Edit it in Code.");
		const found = matches[0];
		if (found) {
			if (!ts.isPropertyAssignment(found) || Literal(found.initializer) === undefined) throw new Error("That field is an expression. Edit it in Code.");
			Replace(changes, found.initializer, Expression(value));
		} else additions.push(`${JSON.stringify(key)}: ${Expression(value)}`);
	}
	if (!additions.length) return;
	if (object) {
		const prefix = object.properties.length && !object.properties.hasTrailingComma ? ", " : " ";
		changes.push({ Start: object.end - 1, End: object.end - 1, Text: `${prefix}${additions.join(", ")} ` });
	} else {
		if (call.arguments.length !== slot) throw new Error("That call cannot be edited safely. Edit it in Code.");
		const last = call.arguments[slot - 1]!;
		changes.push({ Start: last.end, End: last.end, Text: `, { ${additions.join(", ")} }` });
	}
}

function Replace(changes: FSceneSourcePatch[], node: ts.Node, text: string): void {
	changes.push({ Start: node.getStart(), End: node.end, Text: text });
}
function Key(node: ts.PropertyName): string | undefined {
	if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
	if (ts.isComputedPropertyName(node) && ts.isStringLiteral(node.expression)) return node.expression.text;
	return undefined;
}
function Literal(node: ts.Expression): FInspectorJsonValue | undefined {
	if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
	if (ts.isNumericLiteral(node)) return Number.isFinite(Number(node.text)) ? Number(node.text) : undefined;
	if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
	if (node.kind === ts.SyntaxKind.NullKeyword) return null;
	if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
	if (ts.isArrayLiteralExpression(node)) {
		const values = node.elements.map((item) => ts.isSpreadElement(item) ? undefined : Literal(item));
		return values.some((item) => item === undefined) ? undefined : values as FInspectorJsonValue[];
	}
	if (ts.isObjectLiteralExpression(node)) {
		const values: Record<string, FInspectorJsonValue> = {};
		for (const prop of node.properties) {
			if (!ts.isPropertyAssignment(prop)) return undefined;
			const key = Key(prop.name);
			const value = Literal(prop.initializer);
			if (key === undefined || value === undefined || Object.hasOwn(values, key)) return undefined;
			Object.defineProperty(values, key, { value, enumerable: true, writable: true, configurable: true });
		}
		return values;
	}
	return undefined;
}
function Triple(value: FInspectorJsonValue | undefined): value is [number, number, number] {
	return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}
function IsRecord(value: unknown): value is Record<string, FInspectorJsonValue> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
function Equal(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function Expression(value: FInspectorJsonValue): string {
	if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	if (Array.isArray(value)) return `[${value.map(Expression).join(", ")}]`;
	if (IsRecord(value)) return `{ ${Object.entries(value).map(([key, item]) => `${key === "__proto__" ? `[${JSON.stringify(key)}]` : JSON.stringify(key)}: ${Expression(item)}`).join(", ")} }`;
	throw new Error("That field is not a serializable value.");
}
