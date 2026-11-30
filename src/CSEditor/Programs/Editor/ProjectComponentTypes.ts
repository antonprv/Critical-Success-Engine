// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { EngineModuleEntries } from "../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import { DefaultComponentDisplayName } from "../../../CSEngine/Core/Source/Engine/Core/ComponentNames.ts";
import { TypeBodies, type FProjectTypeBody } from "./ProjectServe.ts";

interface FRegisteredComponent {
	Name: string;
	Key: string;
	File: string;
	Module: string;
}

/** Read the same registration declarations the runtime executes, without importing gameplay modules. */
function ReadRegistrationsInternal(module: { Name: string; Entry: string }): FRegisteredComponent[] {
	const source = ts.createSourceFile(module.Entry, readFileSync(module.Entry, "utf8"), ts.ScriptTarget.Latest, true);
	const imports = new Map<string, { Name: string; File: string }>();
	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings || !ts.isNamedImports(bindings) || !statement.moduleSpecifier.text.startsWith(".")) continue;
		const path = resolve(dirname(module.Entry), statement.moduleSpecifier.text);
		for (const item of bindings.elements) {
			imports.set(item.name.text, { Name: item.propertyName?.text ?? item.name.text, File: path.endsWith(".ts") ? path : path + ".ts" });
		}
	}
	const result: FRegisteredComponent[] = [];
	const unsupported = (): never => { throw new Error("Unsupported map component registration in " + module.Entry); };
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
			&& node.expression.name.text === "RegisterMapComponent") {
			let loop = node.parent;
			while (loop && !ts.isForOfStatement(loop)) loop = loop.parent;
			if (!loop || !ts.isForOfStatement(loop) || !ts.isVariableDeclarationList(loop.initializer)) return unsupported();
			const declaration = loop.initializer.declarations[0];
			const names = declaration?.name;
			const call = loop.expression;
			if (!names || !ts.isArrayBindingPattern(names) || names.elements.length !== 2
				|| !ts.isCallExpression(call) || call.expression.getText(source) !== "Object.entries"
				|| call.arguments.length !== 1 || !ts.isObjectLiteralExpression(call.arguments[0]!)) return unsupported();
			const [key, component] = names.elements;
			if (!key || !component || !ts.isBindingElement(key) || !ts.isBindingElement(component)
				|| node.arguments.length !== 2 || node.arguments[0]?.getText(source) !== key.name.getText(source)
				|| node.arguments[1]?.getText(source) !== component.name.getText(source)) return unsupported();
			for (const property of call.arguments[0].properties) {
				if (!ts.isShorthandPropertyAssignment(property) && !ts.isPropertyAssignment(property)) return unsupported();
				const value = ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer;
				if (!ts.isIdentifier(value) || (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))) return unsupported();
				const imported = imports.get(value.text);
				if (!imported) return unsupported();
				result.push({ ...imported, Key: property.name.text, Module: module.Name });
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return result;
}

export function ReadTypeBodies(project: string, engine: string, modules: readonly string[]): FProjectTypeBody[] {
	const types: FProjectTypeBody[] = [];
	const engineTypes = new Map<string, FProjectTypeBody>();
	const identity = (file: string, name: string): string => resolve(file).toLowerCase() + ":" + name;
	const readEngineFile = (file: string): void => {
		for (const entry of TypeBodies(readFileSync(file, "utf8"), "ts")) {
			const key = identity(file, entry.Name);
			if (!engineTypes.has(key)) engineTypes.set(key, { ...entry, Category: "Engine", Selectable: false });
		}
	};
	const take = (dir: string, language: "ts" | "csharp", isProject: boolean): void => {
		const walk = (current: string): void => {
			let entries: string[];
			try { entries = readdirSync(current); }
			catch { return; }
			for (const name of entries) {
				if (name === "node_modules" || name.startsWith(".")) continue;
				const full = join(current, name);
				if (statSync(full).isDirectory()) walk(full);
				else if (language === "csharp" ? name.endsWith(".cs") : /\.(?:ts|js|mjs|cjs)$/.test(name)) {
					if (!isProject) { readEngineFile(full); continue; }
					const path = relative(project, full).replaceAll("\\", "/");
					types.push(...TypeBodies(readFileSync(full, "utf8"), language).map((entry) => ({
						...entry, Category: "Project", Path: path,
						...(language === "csharp" && !modules.includes("CSharpScripting") ? { Selectable: false } : {}),
					})));
				}
			}
		};
		walk(dir);
	};
	take(join(project, "Source"), "ts", true);
	take(join(project, "Source"), "csharp", true);
	take(engine, "ts", false);
	for (const module of EngineModuleEntries) {
		for (const registration of ReadRegistrationsInternal(module)) {
			const id = identity(registration.File, registration.Name);
			if (!engineTypes.has(id)) readEngineFile(registration.File);
			const entry = engineTypes.get(id);
			if (!entry) throw new Error("Registered map component source not found: " + registration.Name);
			// The raw managed bridge has no Class until a concrete project script is selected.
			const selectable = modules.includes(registration.Module) && registration.Key !== "CSharpComponent";
			engineTypes.set(id, {
				...entry, Category: registration.Module, MapKey: registration.Key,
				DisplayName: entry.DisplayName ?? DefaultComponentDisplayName(registration.Key), Selectable: selectable,
			});
		}
	}
	return [...types, ...engineTypes.values()];
}
