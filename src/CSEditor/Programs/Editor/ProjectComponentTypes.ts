// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { EngineModuleEntries } from "../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import { DefaultComponentDisplayName } from "../../../CSEngine/Core/Source/Engine/Core/ComponentNames.ts";
import {
	ComponentSubsystems, DefaultComponentPresentation,
	type EComponentSubsystem, type FComponentPresentation,
} from "../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation.ts";
import { TypeBodies, type FProjectTypeBody } from "./ProjectServe.ts";
import { ModuleOfFile } from "../../../CSEngine/Core/BuildTools/ProjectPlugin.ts";
import { ComponentExportAliases } from "../../Modules/SceneEdit/Source/Components.ts";

interface FRegisteredComponent extends FComponentPresentation {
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
	const objectLiteral = (expression: ts.Expression | undefined): ts.ObjectLiteralExpression | undefined => {
		const value = expression && ts.isAsExpression(expression) ? expression.expression : expression;
		return value && ts.isObjectLiteralExpression(value) ? value : undefined;
	};
	const propertyName = (name: ts.PropertyName | undefined): string | undefined =>
		name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
	const propertyValue = (object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined => {
		const matches = object.properties.filter((property): property is ts.PropertyAssignment =>
			ts.isPropertyAssignment(property) && propertyName(property.name) === name);
		return matches.length === 1 ? matches[0]!.initializer : undefined;
	};
	const isRegistrationField = (expression: ts.Expression | undefined, registrationName: string, field: string): boolean =>
		!!expression && ts.isPropertyAccessExpression(expression)
		&& expression.expression.getText(source) === registrationName && expression.name.text === field;
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
			&& node.expression.name.text === "RegisterMapComponent") {
			let loop = node.parent;
			while (loop && !ts.isForOfStatement(loop)) loop = loop.parent;
			if (!loop || !ts.isForOfStatement(loop) || !ts.isVariableDeclarationList(loop.initializer)) return unsupported();
			const declaration = loop.initializer.declarations[0];
			const names = declaration?.name;
			const call = loop.expression;
			const registrations = ts.isCallExpression(call) && call.expression.getText(source) === "Object.entries"
				&& call.arguments.length === 1 ? objectLiteral(call.arguments[0]) : undefined;
			if (!names || !ts.isArrayBindingPattern(names) || names.elements.length !== 2 || !registrations) return unsupported();
			const [key, registration] = names.elements;
			if (!key || !registration || !ts.isBindingElement(key) || !ts.isBindingElement(registration)
				|| !ts.isIdentifier(key.name) || !ts.isIdentifier(registration.name)
				|| node.arguments.length !== 3 || node.arguments[0]?.getText(source) !== key.name.text
				|| !isRegistrationField(node.arguments[1], registration.name.text, "Type")) return unsupported();
			const presentation = objectLiteral(node.arguments[2]);
			if (!presentation || presentation.properties.length !== 2
				|| !isRegistrationField(propertyValue(presentation, "Icon"), registration.name.text, "Icon")
				|| !isRegistrationField(propertyValue(presentation, "Subsystem"), registration.name.text, "Subsystem")) return unsupported();
			for (const property of registrations.properties) {
				if (!ts.isPropertyAssignment(property)) return unsupported();
				const keyName = propertyName(property.name);
				const entry = objectLiteral(property.initializer);
				if (!keyName || !entry || entry.properties.length !== 3) return unsupported();
				const type = propertyValue(entry, "Type");
				const icon = propertyValue(entry, "Icon");
				const subsystem = propertyValue(entry, "Subsystem");
				if (!type || !ts.isIdentifier(type) || !icon || !ts.isStringLiteral(icon)
					|| !subsystem || !ts.isStringLiteral(subsystem)
					|| !/^[a-z0-9_]+$/.test(icon.text)
					|| !ComponentSubsystems.includes(subsystem.text as EComponentSubsystem)) return unsupported();
				const imported = imports.get(type.text);
				if (!imported) return unsupported();
				result.push({
					...imported, Key: keyName, Module: module.Name,
					Icon: icon.text, Subsystem: subsystem.text as EComponentSubsystem,
				});
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return result;
}

/** Resolve only local class declarations and explicit relative named imports.
 * Unknown bindings, dynamic static declarations and cycles retain the spatial default.
 */
function ReadComponentTraitsInternal(
	entry: FProjectTypeBody, sources: ReadonlyMap<FProjectTypeBody, ts.SourceFile>,
	files: ReadonlyMap<string, ts.SourceFile>, engine: string,
): Pick<FProjectTypeBody, "bRequiresTransform" | "bOwnsPhysicsBody" | "RenderOwnership"> {
	const source = sources.get(entry);
	if (!source) return {};
	const FindClassInternal = (file: ts.SourceFile, name: string): ts.ClassDeclaration | undefined => {
		const matches = file.statements.filter((node): node is ts.ClassDeclaration =>
			ts.isClassDeclaration(node) && node.name?.text === name);
		return matches.length === 1 ? matches[0] : undefined;
	};
	const ResolveBaseInternal = (file: ts.SourceFile, name: string): ts.ClassDeclaration | undefined => {
		const local = FindClassInternal(file, name);
		if (local) return local;
		const imports = file.statements.flatMap(statement => {
			if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
				|| !statement.moduleSpecifier.text.startsWith(".") || statement.importClause?.isTypeOnly) return [];
			const bindings = statement.importClause?.namedBindings;
			if (!bindings || !ts.isNamedImports(bindings)) return [];
			return bindings.elements.filter(item => !item.isTypeOnly && item.name.text === name)
				.map(item => ({ Path: statement.moduleSpecifier.getText(file).slice(1, -1),
					Name: item.propertyName?.text ?? item.name.text }));
		});
		if (imports.length !== 1) return undefined;
		const binding = imports[0]!;
		const path = resolve(dirname(file.fileName), binding.Path);
		const candidates = new Set([path, path + ".ts", path + ".js",
			path.replace(/\.js$/, ".ts"), join(path, "index.ts"), join(path, "index.js")]
			.map(candidate => files.get(candidate)).filter((candidate): candidate is ts.SourceFile => !!candidate));
		if (candidates.size !== 1) return undefined;
		const target = [...candidates][0]!;
		const exports: ts.ClassDeclaration[] = [];
		const direct = FindClassInternal(target, binding.Name);
		if (direct && ts.getModifiers(direct)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) exports.push(direct);
		for (const statement of target.statements) {
			if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || statement.isTypeOnly
				|| !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
			for (const item of statement.exportClause.elements) {
				if (item.isTypeOnly || item.name.text !== binding.Name) continue;
				const declaration = FindClassInternal(target, item.propertyName?.text ?? item.name.text);
				if (declaration) exports.push(declaration);
			}
		}
		return new Set(exports).size === 1 ? exports[0] : undefined;
	};
	const visited = new Set<ts.ClassDeclaration>();
	const ResolveRequirementInternal = (declaration: ts.ClassDeclaration | undefined): boolean => {
		if (!declaration || visited.has(declaration) || ts.getDecorators(declaration)?.length) return false;
		visited.add(declaration);
		const members = declaration.members.filter(member =>
			ts.canHaveModifiers(member) && ts.getModifiers(member)?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword));
		if (declaration.members.some(ts.isClassStaticBlockDeclaration)
			|| members.some(member => member.name && ts.isComputedPropertyName(member.name))) return false;
		const requirements = members.filter(member => member.name &&
			(ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) && member.name.text === "bRequiresTransform");
		if (requirements.length) {
			const property = requirements[0];
			return requirements.length === 1 && property !== undefined && ts.isPropertyDeclaration(property)
				&& !ts.getDecorators(property)?.length && property.initializer?.kind === ts.SyntaxKind.FalseKeyword;
		}
		const base = declaration.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
		return !!base && ts.isIdentifier(base) && ResolveRequirementInternal(ResolveBaseInternal(declaration.getSourceFile(), base.text));
	};
	const declaration = FindClassInternal(source, entry.Name);
	const FindEngineClassInternal = (path: string, name: string): ts.ClassDeclaration | undefined => {
		const file = files.get(resolve(engine, path));
		return file && FindClassInternal(file, name);
	};
	const physicsBody = FindEngineClassInternal("Physics/PhysicsBodies.ts", "CPhysicsBody");
	const meshRenderer = FindEngineClassInternal("MeshRenderer.ts", "CMeshRenderer");
	const material = FindEngineClassInternal("Material.ts", "CMaterial");
	const ancestors = new Set<ts.ClassDeclaration>();
	let current = declaration;
	while (current && !ancestors.has(current)) {
		ancestors.add(current);
		const base = current.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
		current = base && ts.isIdentifier(base) ? ResolveBaseInternal(current.getSourceFile(), base.text) : undefined;
	}
	return {
		...(ResolveRequirementInternal(declaration) ? { bRequiresTransform: false as const } : {}),
		...(physicsBody && ancestors.has(physicsBody) ? { bOwnsPhysicsBody: true as const } : {}),
		...(meshRenderer && ancestors.has(meshRenderer) ? { RenderOwnership: "Mesh Renderer" as const }
			: material && ancestors.has(material) ? { RenderOwnership: "Material" as const } : {}),
	};
}

/** Only simple declarations with a visible public parameterless constructor (or implicit
 * constructor) are selectable. Unknown C# syntax stays unavailable until compiler metadata
 * can prove it; this source scan is not a substitute for the managed assembly registry.
 */
function HasManagedConstructorInternal(entry: FProjectTypeBody): boolean {
	const text = entry.Text;
	if (/\bpartial\s+class\b|^\s*#|\$@?"|@\$"|"""/m.test(text)) return false;
	const tokens = [...text.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|@"(?:[^"]|"")*"|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@?[A-Za-z_]\w*|[^\s]/g)]
		.map(match => match[0]).filter(token => !token.startsWith("//") && !token.startsWith("/*"));
	const declaration = tokens.findIndex((token, index) => token === "class" && tokens[index + 1] === entry.Name);
	if (declaration < 0 || ![":", "{"].includes(tokens[declaration + 2] ?? "")) return false;
	const body = tokens.indexOf("{", declaration + 2);
	if (body < 0) return false;
	const modifiers = new Set(["public", "protected", "internal", "private", "static", "unsafe", "extern"]);
	let depth = 1;
	let member = true;
	let hasInstance = false;
	for (let index = body + 1; index < tokens.length; index++) {
		const token = tokens[index];
		if (depth === 1 && member) {
			let start = index;
			while (tokens[start] === "[") {
				let brackets = 1;
				for (start++; start < tokens.length && brackets > 0; start++) {
					if (tokens[start] === "[") brackets++;
					if (tokens[start] === "]") brackets--;
				}
				if (brackets !== 0) return false;
			}
			const flags = new Set<string>();
			while (modifiers.has(tokens[start] ?? "")) flags.add(tokens[start++]!);
			if (tokens[start] === entry.Name && tokens[start + 1] === "(" && !flags.has("static")) {
				hasInstance = true;
				if (flags.has("public") && tokens[start + 2] === ")") return true;
			}
			member = false;
		}
		if (token === "{") depth++;
		else if (token === "}") {
			depth--;
			if (depth === 0) return !hasInstance;
			if (depth === 1) member = true;
		} else if (depth === 1 && token === ";") member = true;
	}
	return false;
}

export function ReadComponentLibrary(
	project: string, engine: string, modules: readonly string[],
	read = ReadTypeBodies,
): { Types: FProjectTypeBody[]; ComponentCatalogError?: string } {
	try { return { Types: read(project, engine, modules) }; }
	catch (error) {
		return { Types: [], ComponentCatalogError: error instanceof Error ? error.message : String(error) };
	}
}

export function ReadTypeBodies(
	project: string,
	engine: string,
	modules: readonly string[],
	includeProjectTypeScript = true,
	includeProjectCSharp = true,
): FProjectTypeBody[] {
	const types: FProjectTypeBody[] = [];
	const files = new Map<string, ts.SourceFile>();
	const sources = new Map<FProjectTypeBody, ts.SourceFile>();
	const ReadSourceInternal = (file: string): ts.SourceFile => {
		const path = resolve(file);
		const existing = files.get(path);
		if (existing) return existing;
		const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
		files.set(path, source);
		return source;
	};
	const engineTypes = new Map<string, FProjectTypeBody>();
	const identity = (file: string, name: string): string => resolve(file).toLowerCase() + ":" + name;
	const readEngineFile = (file: string): void => {
		const source = ReadSourceInternal(file);
		for (const entry of TypeBodies(source.text, "ts")) {
			const key = identity(file, entry.Name);
			if (!engineTypes.has(key)) {
				const owner = ModuleOfFile(file);
				const metadata: FProjectTypeBody = {
					...entry, Category: "Engine", Selectable: false,
					...(owner && !modules.includes(owner) ? { UnavailableModule: owner } : {}),
				};
				engineTypes.set(key, metadata);
				sources.set(metadata, source);
			}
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
					const source = language === "ts" ? ReadSourceInternal(full) : undefined;
					for (const entry of TypeBodies(source?.text ?? readFileSync(full, "utf8"), language)) {
						const managedPublic = language !== "csharp" || /^[ \t]*((?:(?:public|internal|private|protected|sealed|partial|static|abstract)\s+)*)class\s+/m
							.exec(entry.Text)?.[1]?.split(/\s+/).includes("public") === true;
						const metadata: FProjectTypeBody = {
							...entry, Category: "Project", Path: path,
							Icon: DefaultComponentPresentation.Icon, Subsystem: DefaultComponentPresentation.Subsystem,
							...(!managedPublic || language === "csharp" && !HasManagedConstructorInternal(entry) ? { Selectable: false } : {}),
							...(language === "csharp" && !modules.includes("CSharpScripting") ? { Selectable: false, UnavailableModule: "CSharpScripting" } : {}),
						};
						types.push(metadata);
						if (source) sources.set(metadata, source);
					}
				}
			}
		};
		walk(dir);
	};
	if (includeProjectTypeScript) take(join(project, "Source"), "ts", true);
	if (includeProjectCSharp) take(join(project, "Source"), "csharp", true);
	take(engine, "ts", false);
	for (const module of EngineModuleEntries) {
		for (const registration of ReadRegistrationsInternal(module)) {
			const id = identity(registration.File, registration.Name);
			if (!engineTypes.has(id)) readEngineFile(registration.File);
			const entry = engineTypes.get(id);
			if (!entry) throw new Error("Registered map component source not found: " + registration.Name);
			// The raw managed bridge has no Class until a concrete project script is selected.
			const selectable = modules.includes(registration.Module) && registration.Key !== "CSharpComponent";
			const metadata: FProjectTypeBody = {
				...entry, Category: registration.Module, MapKey: registration.Key,
				Icon: registration.Icon, Subsystem: registration.Subsystem,
				DisplayName: entry.DisplayName ?? DefaultComponentDisplayName(registration.Key), Selectable: selectable,
				...(!modules.includes(registration.Module) ? { UnavailableModule: registration.Module } : {}),
			};
			engineTypes.set(id, metadata);
			sources.set(metadata, ReadSourceInternal(registration.File));
		}
	}
	const all = [...types, ...engineTypes.values()];
	const unavailable = new Map<string, string>();
	const scripts = all.filter((entry) => entry.Language === "ts");
	for (const entry of scripts) {
		if (entry.UnavailableModule) unavailable.set(entry.Name, entry.UnavailableModule);
	}
	const aliases = scripts.flatMap((entry) => ComponentExportAliases(entry.Text));
	for (let previous = -1; previous !== unavailable.size;) {
		previous = unavailable.size;
		for (const [name, alias] of aliases) {
			const owner = unavailable.get(name);
			if (owner && !unavailable.has(alias)) unavailable.set(alias, owner);
		}
		for (const entry of scripts) {
			const base = /\bclass\s+\w+(?:<[^>]*>)?\s+extends\s+(\w+)\b/.exec(entry.Text)?.[1];
			const owner = base && unavailable.get(base);
			if (owner && !unavailable.has(entry.Name)) unavailable.set(entry.Name, owner);
		}
	}
	return all.map((entry) => {
		const owner = entry.UnavailableModule ?? (entry.Language === "ts" ? unavailable.get(entry.Name) : undefined);
		const metadata: FProjectTypeBody = {
			...entry, ...ReadComponentTraitsInternal(entry, sources, files, engine),
		};
		return owner ? { ...metadata, Selectable: false, UnavailableModule: owner } : metadata;
	});
}
