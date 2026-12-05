// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { isAbsolute } from "node:path";
import type {
	FManagedComponentCatalog,
	FManagedComponentCatalogSnapshot,
	FManagedComponentDeclaration,
	FManagedComponentMember,
	FManagedComponentSourceLocation,
	FProjectScriptCatalogSnapshot,
	FScriptCatalogEntry,
	FScriptCatalogSnapshot,
	FScriptEnumField,
	FScriptExposedField,
	FScriptVectorDefault,
} from "../../../../Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import {
	CopyManagedCollectionDefault, CopyManagedSliderBounds, CopyManagedVectorDefault,
	IsManagedCollectionShape, IsManagedDisplayHint, IsManagedEnumNames, IsManagedObjectMembers,
} from "../../../../Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { ReadProjectStatusJson } from "./ProjectStatusTransport";

const ScriptStates = new Set(["building", "ready", "failed"]);
const ManagedStates = new Set(["absent", "building", "ready", "failed"]);
const GuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Invalid = (): never => { throw new Error("The script catalog response is invalid."); };

function Record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function NonemptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value === value.trim();
}

function DisplayString(value: unknown): value is string {
	return typeof value === "string" && !/[\u0000-\u001f\u007f]/.test(value);
}

function IsEnumValue(value: unknown): value is string | number {
	return typeof value === "string" || typeof value === "number" && Number.isFinite(value);
}

function ReadEnumFields(value: unknown): FScriptEnumField[] {
	if (!Array.isArray(value) || value.length > 4096) return Invalid();
	const names = new Set<string>();
	return value.map(field => {
		if (!Record(field) || !NonemptyString(field.Name) || names.has(field.Name)
			|| !Array.isArray(field.Choices) || !field.Choices.length
			|| field.Choices.length > 4096) return Invalid();
		names.add(field.Name);
		const choiceNames = new Set<string>();
		const choices = field.Choices.map(choice => {
			if (!Record(choice) || typeof choice.Name !== "string"
				|| choiceNames.has(choice.Name) || !IsEnumValue(choice.Value)) return Invalid();
			choiceNames.add(choice.Name);
			return { Name: choice.Name, Value: choice.Value };
		});
		const defaultValue = field.Default;
		if (defaultValue === undefined) return { Name: field.Name, Choices: choices };
		if (!IsEnumValue(defaultValue) || !choices.some(choice => choice.Value === defaultValue)) return Invalid();
		return { Name: field.Name, Choices: choices, Default: defaultValue };
	});
}

function FieldName(value: unknown): value is string {
	return typeof value === "string" && value.length <= 256
		&& /^[$_\p{ID_Start}][$\p{ID_Continue}\u200C\u200D]*$/u.test(value);
}

function ReadScriptSlider(value: unknown): FScriptExposedField["Slider"] | undefined {
	if (!Record(value) || Object.keys(value).some(key => key !== "Minimum" && key !== "Maximum")) {
		return undefined;
	}
	const { Minimum, Maximum } = value;
	if (typeof Minimum !== "number" || typeof Maximum !== "number"
		|| !Number.isFinite(Minimum) || !Number.isFinite(Maximum) || Minimum >= Maximum) {
		return undefined;
	}
	return { Minimum, Maximum };
}

function ReadExposedFields(value: unknown): FScriptExposedField[] {
	if (!Array.isArray(value) || value.length === 0 || value.length > 4096) {
		return Invalid();
	}
	const names = new Set<string>();

	return value.map(field => {
		if (!Record(field) || !FieldName(field.Name) || names.has(field.Name)
			|| Object.keys(field).some(key => !["Name", "ExposedName", "Slider", "DisplayHint"].includes(key))) {
			return Invalid();
		}
		names.add(field.Name);
		const slider = field.Slider === undefined ? undefined : ReadScriptSlider(field.Slider);
		if (field.Slider !== undefined && slider === undefined) return Invalid();
		if (field.DisplayHint !== undefined && field.DisplayHint !== "Vector2" && field.DisplayHint !== "Vector3") {
			return Invalid();
		}
		if (field.ExposedName !== undefined
			&& (!NonemptyString(field.ExposedName) || !DisplayString(field.ExposedName))) {
			return Invalid();
		}
		return {
			Name: field.Name,
			...(field.ExposedName === undefined ? {} : { ExposedName: field.ExposedName }),
			...(slider === undefined ? {} : { Slider: slider }),
			...(field.DisplayHint === undefined ? {} : { DisplayHint: field.DisplayHint }),
		};
	});
}

function ReadVectorFields(value: unknown): string[] {
	if (!Array.isArray(value) || value.length > 4096
		|| value.some(name => typeof name !== "string" || name.length > 256
			|| !/^[$_\p{ID_Start}][$\p{ID_Continue}\u200C\u200D]*$/u.test(name))
		|| new Set(value).size !== value.length) return Invalid();
	return [...value] as string[];
}

function ReadVectorDefaults(
	value: unknown, planar: readonly string[], spatial: readonly string[],
): FScriptVectorDefault[] {
	if (!Array.isArray(value) || value.length > planar.length + spatial.length) return Invalid();
	const planarNames = new Set(planar);
	const spatialNames = new Set(spatial);
	const names = new Set<string>();
	return value.map(field => {
		if (!Record(field) || !FieldName(field.Name)
			|| names.has(field.Name) || !Record(field.Axes)
			|| Object.keys(field).some(key => key !== "Name" && key !== "Axes")) return Invalid();
		const { Name, Axes } = field;
		const isSpatial = spatialNames.has(Name);
		if (isSpatial === planarNames.has(Name)
			|| Object.keys(Axes).length !== (isSpatial ? 3 : 2)
			|| typeof Axes.X !== "number" || !Number.isFinite(Axes.X)
			|| typeof Axes.Y !== "number" || !Number.isFinite(Axes.Y)) return Invalid();
		const z = Axes.Z;
		if (isSpatial && (typeof z !== "number" || !Number.isFinite(z))) return Invalid();
		names.add(Name);
		return { Name, Axes: { X: Axes.X, Y: Axes.Y, ...(isSpatial ? { Z: z as number } : {}) } };
	});
}

function ReadScriptStatus(value: unknown): FScriptCatalogSnapshot {
	if (!Record(value)) return Invalid();
	const status = value as unknown as FScriptCatalogSnapshot;
	if (!ScriptStates.has(status.state)
		|| ![status.revision, status.completed, status.successful].every(n => Number.isSafeInteger(n) && n >= 0)
		|| status.revision === 0 || status.successful > status.completed || status.completed > status.revision
		|| !Array.isArray(status.entries) || (status.successful === 0 && status.entries.length !== 0)) return Invalid();
	if (status.state === "building") {
		if (status.completed === status.revision || status.error !== null) return Invalid();
	} else if (status.state === "ready") {
		if (status.successful !== status.revision || status.error !== null) return Invalid();
	} else if (status.completed !== status.revision || status.successful === status.revision
		|| typeof status.error !== "string" || status.error.length > 4096) return Invalid();

	const names = new Set<string>();
	const entries: FScriptCatalogEntry[] = [];
	for (const entry of status.entries) {
		if (!Record(entry) || !NonemptyString(entry.Name) || !NonemptyString(entry.File)
			|| !NonemptyString(entry.Export) || !NonemptyString(entry.Module)
			|| typeof entry.Text !== "string" || names.has(entry.Name)
			|| entry.Path !== undefined && !NonemptyString(entry.Path)
			|| entry.DisplayName !== undefined && !NonemptyString(entry.DisplayName)
			|| entry.ScriptAliases !== undefined && (!Array.isArray(entry.ScriptAliases)
				|| entry.ScriptAliases.some((alias: unknown) => !NonemptyString(alias))
				|| new Set(entry.ScriptAliases).size !== entry.ScriptAliases.length)
			|| entry.bRequiresTransform !== undefined && entry.bRequiresTransform !== false
			|| entry.bOwnsPhysicsBody !== undefined && entry.bOwnsPhysicsBody !== true
			|| entry.bAuthoredCollisionBody !== undefined
				&& (entry.bAuthoredCollisionBody !== true || entry.bOwnsPhysicsBody !== true)
			|| entry.RenderOwnership !== undefined && entry.RenderOwnership !== "Mesh Renderer" && entry.RenderOwnership !== "Material") return Invalid();
		names.add(entry.Name);
		const planar = entry.Vector2Fields === undefined ? undefined : ReadVectorFields(entry.Vector2Fields);
		const spatial = entry.VectorFields === undefined ? undefined : ReadVectorFields(entry.VectorFields);
		entries.push({
			Name: entry.Name, File: entry.File, Export: entry.Export, Module: entry.Module, Text: entry.Text,
			...(entry.Path !== undefined ? { Path: entry.Path } : {}),
			...(entry.DisplayName !== undefined ? { DisplayName: entry.DisplayName } : {}),
			...(entry.ScriptAliases !== undefined ? { ScriptAliases: [...entry.ScriptAliases] } : {}),
			...(entry.bRequiresTransform === false ? { bRequiresTransform: false as const } : {}),
			...(entry.bOwnsPhysicsBody === true ? { bOwnsPhysicsBody: true as const } : {}),
			...(entry.bAuthoredCollisionBody === true ? { bAuthoredCollisionBody: true as const } : {}),
			...(entry.EnumFields !== undefined ? { EnumFields: ReadEnumFields(entry.EnumFields) } : {}),
			...(spatial ? { VectorFields: spatial } : {}),
			...(planar ? { Vector2Fields: planar } : {}),
			...(entry.VectorDefaults === undefined ? {} : {
				VectorDefaults: ReadVectorDefaults(
					entry.VectorDefaults, planar ?? [], spatial ?? [],
				),
			}),
			...(entry.ExposedFields !== undefined ? { ExposedFields: ReadExposedFields(entry.ExposedFields) } : {}),
			...(entry.RenderOwnership !== undefined ? { RenderOwnership: entry.RenderOwnership } : {}),
		});
	}
	return {
		state: status.state, revision: status.revision, completed: status.completed,
		successful: status.successful, error: status.error, entries,
	};
}

function ReadManagedMember(value: unknown): FManagedComponentMember {
	if (!Record(value) || !NonemptyString(value.Name)
		|| !NonemptyString(value.DeclaringType) || !NonemptyString(value.Type)
		|| value.Kind !== "field" && value.Kind !== "property"
		|| typeof value.Writable !== "boolean") return Invalid();
	const exposed = value.Exposed === undefined ? false : value.Exposed;
	if (typeof exposed !== "boolean") return Invalid();
	const displayName = value.DisplayName === null || value.DisplayName === undefined
		? null : value.DisplayName;
	if (displayName !== null && (!NonemptyString(displayName)
		|| !DisplayString(displayName) || !exposed)) return Invalid();
	const objectMembers = value.ObjectMembers;
	if (objectMembers !== undefined && (!exposed || !IsManagedObjectMembers(objectMembers))) return Invalid();
	const enumNames = value.EnumNames;
	if (enumNames !== undefined && (!exposed || !IsManagedEnumNames(enumNames))) return Invalid();
	const enumDefault = value.EnumDefault;
	if (enumDefault !== undefined && (value.Kind !== "field"
		|| typeof enumDefault !== "string" || !enumNames?.includes(enumDefault))) return Invalid();
	const collection = value.Collection;
	if (collection !== undefined && (!exposed || enumNames !== undefined
		|| !IsManagedCollectionShape(collection, value.Type))) return Invalid();
	const collectionDefault = collection && value.Kind === "field"
		? CopyManagedCollectionDefault(value.CollectionDefault, collection) : undefined;
	if (value.CollectionDefault !== undefined && collectionDefault === undefined) return Invalid();
	const vectorDefault = exposed && value.Kind === "field" && enumNames === undefined && collection === undefined
		? CopyManagedVectorDefault(value.VectorDefault, value.Type) : undefined;
	if (value.VectorDefault !== undefined && vectorDefault === undefined) return Invalid();
	const slider = exposed && enumNames === undefined && collection === undefined
		? CopyManagedSliderBounds(value.Slider, value.Type) : undefined;
	if (value.Slider !== undefined && slider === undefined) return Invalid();
	return {
		Name: value.Name,
		DeclaringType: value.DeclaringType,
		Type: value.Type,
		Kind: value.Kind,
		Writable: value.Writable,
		Exposed: exposed,
		DisplayName: displayName,
		...(objectMembers === undefined ? {} : { ObjectMembers: objectMembers }),
		...(enumNames === undefined ? {} : { EnumNames: enumNames }),
		...(enumDefault === undefined ? {} : { EnumDefault: enumDefault }),
		...(collectionDefault === undefined ? {} : { CollectionDefault: collectionDefault }),
		...(vectorDefault === undefined ? {} : { VectorDefault: vectorDefault }),
		...(slider === undefined ? {} : { Slider: slider }),
		...(exposed && IsManagedDisplayHint(value.DisplayHint) ? { DisplayHint: value.DisplayHint } : {}),
		...(collection === undefined ? {} : { Collection: {
			Kind: collection.Kind, ElementType: collection.ElementType,
		} }),
	};
}

function SafeSourcePath(value: unknown): value is string {
	if (typeof value !== "string" || !value.startsWith("Source/")
		|| value.includes("\\") || value.startsWith("/") || isAbsolute(value)) return false;
	return value.split("/").every(part => part.length > 0 && part !== "." && part !== ".."
		&& !part.includes(":") && !/[\u0000-\u001f\u007f]/.test(part));
}

function ReadManagedLocation(value: unknown): FManagedComponentSourceLocation {
	if (!Record(value) || !SafeSourcePath(value.File)
		|| !Number.isSafeInteger(value.Line) || (value.Line as number) <= 0
		|| !Number.isSafeInteger(value.Column) || (value.Column as number) <= 0) return Invalid();
	return { File: value.File, Line: value.Line as number, Column: value.Column as number };
}

function ReadManagedDeclaration(value: unknown): FManagedComponentDeclaration {
	if (!Record(value) || !NonemptyString(value.Name) || !NonemptyString(value.FullName)
		|| value.DisplayName !== null && value.DisplayName !== undefined && !DisplayString(value.DisplayName)
		|| !Array.isArray(value.ScriptAliases) || value.ScriptAliases.length > 128
		|| !Array.isArray(value.Members) || value.Members.length > 4096
		|| !Array.isArray(value.SourceLocations) || value.SourceLocations.length > 2048) return Invalid();
	const aliases: string[] = [];
	const aliasSet = new Set<string>();
	for (const alias of value.ScriptAliases) {
		if (!NonemptyString(alias) || alias.includes(",") || aliasSet.has(alias)) return Invalid();
		if (alias !== value.FullName) {
			aliasSet.add(alias);
			aliases.push(alias);
		}
	}
	return {
		Name: value.Name,
		FullName: value.FullName,
		DisplayName: value.DisplayName === undefined ? null : value.DisplayName as string | null,
		ScriptAliases: aliases,
		Members: value.Members.map(ReadManagedMember),
		SourceLocations: value.SourceLocations.map(ReadManagedLocation),
	};
}

function ReadManagedCatalog(value: unknown): FManagedComponentCatalog {
	if (!Record(value) || !NonemptyString(value.AssemblyName)
		|| value.AssemblyName.includes("/") || value.AssemblyName.includes("\\")
		|| value.AssemblyName.includes(":") || !NonemptyString(value.ModuleVersionId)
		|| !GuidPattern.test(value.ModuleVersionId)
		|| !Array.isArray(value.Components) || value.Components.length > 10000) return Invalid();
	const components = value.Components.map(ReadManagedDeclaration);
	const fullNames = new Set<string>();
	const keys = new Map<string, string>();
	for (const component of components) {
		if (fullNames.has(component.FullName)) return Invalid();
		fullNames.add(component.FullName);
		for (const key of [component.FullName, ...component.ScriptAliases]) {
			const owner = keys.get(key);
			if (owner !== undefined && owner !== component.FullName) return Invalid();
			keys.set(key, component.FullName);
		}
	}
	return {
		AssemblyName: value.AssemblyName,
		ModuleVersionId: value.ModuleVersionId.toLowerCase(),
		Components: components,
	};
}

function ReadManagedStatus(value: unknown): FManagedComponentCatalogSnapshot {
	if (!Record(value) || typeof value.state !== "string" || !ManagedStates.has(value.state)) return Invalid();
	const revision = value.revision;
	const completed = value.completed;
	const successful = value.successful;
	if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0
		|| typeof completed !== "number" || !Number.isSafeInteger(completed) || completed < 0
		|| typeof successful !== "number" || !Number.isSafeInteger(successful) || successful < 0
		|| successful > completed || completed > revision
		|| value.error !== null && (typeof value.error !== "string" || value.error.length > 4096)) return Invalid();
	const state = value.state as FManagedComponentCatalogSnapshot["state"];
	const catalog = value.catalog === null ? null : ReadManagedCatalog(value.catalog);
	if (state === "absent") {
		if (revision !== 0 || completed !== 0 || successful !== 0
			|| value.error !== null || catalog !== null) return Invalid();
	} else if (state === "building") {
		if (revision === 0 || completed === revision || value.error !== null
			|| (successful === 0) !== (catalog === null)) return Invalid();
	} else if (state === "ready") {
		if (revision === 0 || completed !== revision
			|| successful !== revision || value.error !== null || catalog === null) return Invalid();
	} else if (revision === 0 || completed !== revision
		|| successful === revision || typeof value.error !== "string"
		|| (successful === 0) !== (catalog === null)) return Invalid();
	return {
		state, revision, completed, successful, error: value.error as string | null, catalog,
	};
}

/** Fixed endpoint, read-only metadata. It is not safe to execute declaration text or open paths from it. */
export async function ReadScriptCatalog(url: string): Promise<FProjectScriptCatalogSnapshot> {
	const response = await ReadProjectStatusJson(
		url, "/__cse/script-catalog", "script catalog", 16 * 1024 * 1024,
	) as FProjectScriptCatalogSnapshot | null;
	if (!Record(response)) return Invalid();
	return {
		status: ReadScriptStatus(response.status),
		managed: ReadManagedStatus(response.managed),
	};
}
