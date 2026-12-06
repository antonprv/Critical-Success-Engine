// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CopyValue, IsDictionaryKey, FieldsFromCSharp, FieldsFromTypeScript, type FInspectorJsonValue, type TInspectorListScalar } from "../../Inspector/Source/Expose";
import { DegreesFromQuaternion, FormatDegrees, IdentityRotation } from "./Orientation";
import type { FTextEntity } from "./SceneText";
import { HasAmbiguousComponentAddress, RenderOwnershipOf } from "./Components";
import type { FManagedComponentMember, FManagedObjectMember, FManagedSliderBounds, FScriptEnumField, FScriptExposedField, FScriptVectorDefault } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { CollisionRenderers, IsCollisionBody } from "./CollisionAuthoring";
import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import { DefaultComponentPresentation, type EComponentSubsystem } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";
import {
	BlenderToLegacyExtents, LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";

export interface FInspectorRow {
	Name: string;
	Declared: string;
	Editable: boolean;
	Text: string;
	LiveField?: { componentName: string; field: string; label: string; managed?: true; };
	Choices?: { Value: string; Label: string }[];
	EnumNames?: readonly string[];
	ScriptEnumChoices?: FScriptEnumField["Choices"];
	/** Explicit map Transform presence action on the identity row. */
	TransformAction?: "add" | "remove";
	/** Component header rows can be removed from the entity. */
	Removable?: boolean;
	Icon?: string;
	Subsystem?: EComponentSubsystem;
	/** An editable list can grow by one copied item. */
	Append?: boolean;
	CreateObject?: true;
	CreateCollection?: "list" | "dictionary";
	/** One item of an editable list can be removed. */
	Drop?: boolean;
	ListScalar?: TInspectorListScalar;
	DictionaryScalar?: TInspectorListScalar;
	DictionaryEntry?: true;
	ManagedInt32?: boolean;
	ManagedScalar?: TInspectorListScalar;
	ManagedSingle?: true;
	Slider?: FManagedSliderBounds & { Type: string };
	ScriptVectorAxis?: true;
	DictionaryMutable?: boolean;
	SourceEmptyDictionary?: true;
	SourceEmptyList?: true;
	SourceCollection?: FInspectorJsonValue[] | Record<string, FInspectorJsonValue>;
	ListMovement?: { Up: boolean; Down: boolean };
	/** A boolean value is a checkbox. Reset is the transform action. */
	Kind?: "bool" | "number" | "reset" | "component" | "mesh-preset" | "mesh-model" | "material-color" | "choice" | "collision-shape";
}

export interface FInspectorSource {
	Name?: string;
	Language: "ts" | "csharp";
	Text: string;
	DisplayName?: string;
	ScriptAliases?: readonly string[];
	bCompilerComponent?: true;
	Selectable?: boolean;
	UnavailableModule?: string;
	MapKey?: string;
	Category?: string;
	Icon?: string;
	Subsystem?: EComponentSubsystem;
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	bAuthoredCollisionBody?: true;
	RenderOwnership?: "Mesh Renderer" | "Material";
	Members?: readonly FManagedComponentMember[];
	EnumFields?: readonly FScriptEnumField[];
	VectorFields?: readonly string[];
	Vector2Fields?: readonly string[];
	VectorDefaults?: readonly FScriptVectorDefault[];
	ExposedFields?: readonly FScriptExposedField[];
}

/** Copies the declared finite axes and rejects any other initializer. */
function ScriptVectorAxes(
	axes: FScriptVectorDefault["Axes"] | undefined,
	names: readonly string[],
): Record<string, number> | undefined {
	if ( !axes || Object.keys( axes ).length !== names.length ) {
		return undefined;
	}
	const picked: Record<string, number> = {};

	for ( const name of names ) {
		const value = axes[name as keyof typeof axes];

		if ( typeof value !== "number" || !Number.isFinite( value ) ) {
			return undefined;
		}
		picked[name] = value;
	}
	return picked;
}

/** Projects the selected entity and its exposed component fields into inspector rows. */
export function BuildInspectorRows(
	entity: FTextEntity,
	types: ReadonlyMap<string, FInspectorSource | null>,
	typescript: string,
	csharp: string,
	managedTypes: ReadonlyMap<string, FInspectorSource | null> = types,
): FInspectorRow[] {
	const rows: FInspectorRow[] = [
		{ Name: "Name", Declared: "Entity.Name", Editable: true, Text: entity.Name,
			...(entity.bMapEntity ? { TransformAction: entity.bHasTransform === false ? "add" as const : "remove" as const } : {}) },
	];
	if (entity.bHasTransform !== false) {
		const position = LegacyToBlenderVector(entity.Position ?? [0, 0, 0]);
		const rotation = LegacyToBlenderRotation(entity.Rotation ?? IdentityRotation);
		const degrees = entity.Pending?.some((option) => option.Key === "rotation") ? null : DegreesFromQuaternion(rotation);
		rows.push(
			{ Name: "Position.x", Declared: "Transform.Position/0", Editable: true, Text: String(position[0]) },
			{ Name: "Position.y", Declared: "Transform.Position/1", Editable: true, Text: String(position[1]) },
			{ Name: "Position.z", Declared: "Transform.Position/2", Editable: true, Text: String(position[2]) },
		);
		if (degrees) {
			rows.push(
				{ Name: "Rotation.x", Declared: "Transform.Rotation/0", Editable: true, Text: FormatDegrees(degrees[0]) },
				{ Name: "Rotation.y", Declared: "Transform.Rotation/1", Editable: true, Text: FormatDegrees(degrees[1]) },
				{ Name: "Rotation.z", Declared: "Transform.Rotation/2", Editable: true, Text: FormatDegrees(degrees[2]) },
			);
		}
		if (entity.Size) {
			const size = BlenderToLegacyExtents(entity.Size);
			for (const [axis, label] of ["x", "y", "z"].entries()) {
				rows.push({ Name: `Size.${label}`, Declared: `Transform.Size/${axis}`, Editable: true, Text: String(size[axis]) });
			}
		}
		if (entity.bMapEntity) {
			const scale = BlenderToLegacyExtents(entity.Scale ?? [1, 1, 1]);
			for (const [axis, label] of ["x", "y", "z"].entries()) {
				rows.push({ Name: `Scale.${label}`, Declared: `Transform.Scale/${axis}`, Editable: true, Text: String(scale[axis]) });
			}
		}
		rows.push({ Name: "Reset transform", Declared: "Transform.Reset", Editable: false, Text: "Reset", Kind: "reset" });
	}
	if (entity.Helper === "StaticBox") {
		rows.push(
			{ Name: "MeshRenderer", Declared: "StaticBox.MeshRenderer", Editable: false, Text: "", Kind: "component" },
			{ Name: "Mesh", Declared: "StaticBox.Mesh", Editable: false, Text: "Box" },
			{ Name: "Color", Declared: "StaticBox.Color", Editable: false, Text: entity.Color?.join(", ") ?? "Set in Code" },
			{ Name: "StaticBody", Declared: "StaticBox.StaticBody", Editable: false, Text: "", Kind: "component" },
			{ Name: "Shape", Declared: "StaticBox.Shape", Editable: false, Text: "Box" },
		);
	}
	const ambiguous = new Set<string>();
	for (const component of entity.Components) {
		if (HasAmbiguousComponentAddress(entity, component.Type)) {
			if (!ambiguous.has(component.Type)) {
				ambiguous.add(component.Type);
				rows.push({ Name: component.Type + " (ambiguous)", Declared: component.Type,
					Editable: false, Removable: false, Text: "comp / csharp", Kind: "component",
					Icon: DefaultComponentPresentation.Icon, Subsystem: DefaultComponentPresentation.Subsystem });
			}
			continue;
		}
		const className = component.Type.slice(component.Type.lastIndexOf(".") + 1);
		const language = component.Kind === "csharp" ? "csharp" : "ts";
		const library = language === "csharp" ? managedTypes : types;
		const exact = library.get(component.Type);
		const short = library.get(className);
		// Qualified compiler identities and aliases must resolve exactly.
		const candidate = exact === undefined ? (short?.bCompilerComponent ? null : short) : exact;
		const known = candidate?.Language === language ? candidate : undefined;
		const defaultName = DefaultComponentDisplayName(className);
		const label = component.Kind === "csharp"
			? known?.DisplayName ?? defaultName
			: entity.bMapEntity ? known?.DisplayName ?? defaultName : component.Type;
		rows.push({ Name: label, Declared: component.Type, Editable: false, Text: component.Kind, Removable: true,
			Icon: known?.Icon ?? DefaultComponentPresentation.Icon,
			Subsystem: known?.Subsystem ?? DefaultComponentPresentation.Subsystem });
		// Do not expose editable fields from an arbitrary declaration or fallback.
		if (candidate === null || (known?.Language === "ts" && known.bCompilerComponent
			&& (known.Selectable === false || known.UnavailableModule))) continue;
		let specialFields: readonly string[] = [];
		if (entity.bMapEntity && IsCollisionBody(component, types)) {
			const convex = component.Props.CollisionMode === "Convex";
			rows.push({
				Name: "Collision mode", Declared: component.Type + ".CollisionMode",
				Editable: true, Text: convex ? "Convex" : "Simple", Kind: "choice",
				Choices: ["Simple", "Convex"].map((mode) => ({ Value: mode, Label: mode })),
			});
			rows.push({
				Name: "Show collision", Declared: component.Type + ".ShowCollision",
				Editable: true, Text: component.Props.ShowCollision === true ? "true" : "false", Kind: "bool",
			});
			if (convex) {
				const renderers = CollisionRenderers(entity, types).map(({ Props }, index) => ({
					Value: String(index),
					Label: String(Props.Model || Props.Preset || "Mesh Renderer").split("/").at(-1)!,
				}));
				const last = renderers.at(-1);
				rows.push({
					Name: "Collision renderer", Declared: component.Type + ".CollisionRenderer",
					Editable: !!last, Text: String(component.Props.CollisionRenderer ?? ""), Kind: "choice",
					Choices: [
						{ Value: "", Label: last ? `Last renderer (${last.Label})` : "No mesh renderers" },
						...renderers.map(({ Value, Label }, index) => ({ Value, Label: `${index + 1}. ${Label}` })),
					],
				});
			} else {
				rows.push({
					Name: "Collision shape", Declared: component.Type + ".CollisionShape",
					Editable: true, Text: String(component.Props.CollisionShape ?? ""), Kind: "collision-shape",
				});
			}
			if (!known?.bCompilerComponent) continue;
			specialFields = ["CollisionMode", "CollisionRenderer", "CollisionShape", "ShowCollision"];
		}
		const renderOwner = RenderOwnershipOf(component, types);
		if (entity.bMapEntity && renderOwner === "Mesh Renderer") {
			rows.push(
				{ Name: "Preset", Declared: component.Type + ".Preset", Editable: true, Text: String(component.Props.Preset ?? ""), Kind: "mesh-preset" },
				{ Name: "Model", Declared: component.Type + ".Model", Editable: true, Text: String(component.Props.Model ?? ""), Kind: "mesh-model" },
			);
			if (!known?.bCompilerComponent) continue;
			specialFields = ["Preset", "Model"];
		}
		if (renderOwner === "Material" && (entity.bMapEntity || component.Type === "CMaterial")) {
			rows.push({ Name: "Color", Declared: component.Type + ".Color", Editable: true, Text: JSON.stringify(component.Props.Color ?? [0.75, 0.78, 0.82]), Kind: "material-color" });
			if (!known?.bCompilerComponent) continue;
			specialFields = ["Color"];
		}
		const text = known?.Text ?? ClassBody(component.Kind === "csharp" ? csharp : typescript, className);
		const fields = language === "csharp" && known?.Members
			? {
				Fields: known.Members.filter( member => member.Exposed ).map( member => ( {
					Name: member.DisplayName ?? member.Name,
					Declared: member.Name,
					Editable: member.Writable,
					EnumNames: member.EnumNames,
					SourceDefault: member.EnumDefault ?? member.CollectionDefault ?? member.Slider?.Default,
					SourceCollection: member.CollectionDefault,
					Collection: member.Collection,
					ManagedType: member.Type,
					Slider: member.Slider,
					DisplayHint: member.DisplayHint,
					ObjectMembers: member.ObjectMembers,
					VectorDefault: member.VectorDefault,
					Kind: member.Kind,
				} ) ),
			}
			: language === "csharp" ? FieldsFromCSharp(text) : FieldsFromTypeScript(text, [...(known?.VectorFields ?? []), ...(known?.Vector2Fields ?? []), ...(known?.EnumFields?.map(field => field.Name) ?? [])], known?.ExposedFields);
		for (const field of fields.Fields) {
			if (specialFields.includes(field.Declared)) continue;
			const head = `${component.Type}.${field.Declared}`;
			const collection = "Collection" in field ? field.Collection : undefined;
			const objectMembers = "ObjectMembers" in field ? field.ObjectMembers : undefined;
			const managedType = "ManagedType" in field ? field.ManagedType : undefined;
			const managedPrimitive = managedType === "System.String" || managedType === "System.Boolean"
				|| managedType === "System.Int32" || managedType === "System.Single" || managedType === "System.Double";
			const liveField = language === "ts"
				? { componentName: known?.Name ?? className, field: field.Declared, label: field.Name }
				: (collection || objectMembers || managedPrimitive) && "Kind" in field && field.Kind === "field"
					? { componentName: component.Type, field: field.Declared, label: field.Name, managed: true as const }
					: undefined;
			const presentation = language === "ts"
				? known?.ExposedFields?.find(entry => entry.Name === field.Declared) : undefined;
			const enumField = language === "ts"
				? known?.EnumFields?.find(entry => entry.Name === field.Declared) : undefined;
			if (enumField) {
				const selected = Object.hasOwn(component.Props, field.Declared)
					? component.Props[field.Declared] : enumField.Default;
				rows.push({
					Name: field.Name, Declared: head, Editable: field.Editable,
					Kind: "choice", Text: JSON.stringify(selected) ?? "",
					...(liveField ? { LiveField: liveField } : {}), ScriptEnumChoices: enumField.Choices,
					Choices: enumField.Choices.map(option => ({
						Value: JSON.stringify(option.Value), Label: option.Name,
					})),
				});
				continue;
			}
			const authored = Object.hasOwn(component.Props, field.Declared);
			const scriptVector2 = language === "ts" && known?.Vector2Fields?.includes(field.Declared);
			const scriptVector = scriptVector2 || (language === "ts" && known?.VectorFields?.includes(field.Declared));
			if (scriptVector || managedType === "System.Numerics.Vector2" || managedType === "System.Numerics.Vector3") {
				const axes = scriptVector2 || managedType === "System.Numerics.Vector2" ? ["X", "Y"] : ["X", "Y", "Z"];
				const defaults = known?.VectorDefaults?.find(
					entry => entry.Name === field.Declared,
				)?.Axes;
				const source = authored ? undefined : scriptVector
					? ScriptVectorAxes( defaults, axes )
					: "VectorDefault" in field ? field.VectorDefault : undefined;
				const value = authored ? component.Props[field.Declared] : source;
				const target = scriptVector ? liveField : "Kind" in field && field.Kind === "field"
					? { componentName: component.Type, field: field.Declared, label: field.Name, managed: true as const }
					: undefined;
				if (target || (source && field.Editable)) {
					rows.push({ Name: field.Name, Declared: head, Editable: false, Text: "",
						...(source && field.Editable ? { SourceCollection: source } : {}),
						...(target ? { LiveField: target } : {}) });
				}
				const entries = value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
				for (const axis of axes) {
					const matches = entries.filter(([key]) => (scriptVector ? key : key.toUpperCase()) === axis);
					const [key, number] = matches[0] ?? [axis, undefined];
					const valid = matches.length === 1 && typeof number === "number"
						&& Number.isFinite(scriptVector ? number : Math.fround(number));
					rows.push({ Name: `${field.Name} ${axis}`, Declared: `${head}/${key}`, Kind: "number",
						...(scriptVector ? { ScriptVectorAxis: true as const } : {}),
						Editable: field.Editable && valid, Text: valid ? String(number) : "" });
				}
				continue;
			}
			const managedScalar = ManagedCollectionScalar(collection);
			const managedInt32 = collection?.ElementType === "System.Int32";
			const listScalar = collection?.Kind === "list" ? managedScalar
				: "ListScalar" in field ? field.ListScalar : undefined;
			const defaultValue = "SourceDefault" in field ? field.SourceDefault : undefined;
			const editable = field.Editable;
			const sourceCollection = !authored && collection && "SourceCollection" in field
				? field.SourceCollection : undefined;
			const sourceEmptyDictionary = !authored && "SourceEmptyDictionary" in field && field.SourceEmptyDictionary;
			const value = authored
				? component.Props[field.Declared]
				: sourceEmptyDictionary ? {}
					: Array.isArray(defaultValue) && !listScalar ? undefined : defaultValue;
			if ("EnumNames" in field && field.EnumNames) {
				rows.push({ Name: field.Name, Declared: head, Editable: field.Editable, Text: TextOf(value),
					Kind: "choice", EnumNames: field.EnumNames,
					LiveField: { componentName: component.Type, field: field.Declared, label: field.Name, managed: true },
					Choices: field.EnumNames.map(name => ({ Value: name, Label: name })) });
				continue;
			}
			const dictionaryScalar = collection?.Kind === "dictionary" ? managedScalar
				: "DictionaryScalar" in field ? field.DictionaryScalar : undefined;
			if (dictionaryScalar && value && typeof value === "object" && !Array.isArray(value)) {
				rows.push({ Name: field.Name, Declared: head, Editable: false, DictionaryMutable: editable,
					Text: String(Object.keys(value).length), DictionaryScalar: dictionaryScalar,
					...(sourceEmptyDictionary ? { SourceEmptyDictionary: true as const } : {}),
					...(sourceCollection ? { SourceCollection: sourceCollection } : {}),
					...(liveField ? { LiveField: liveField } : {}),
				});
				for (const [key, item] of Object.entries(value)) {
					const entryEditable = editable && IsDictionaryKey(key) && typeof item === dictionaryScalar;
					rows.push({ ...FieldRow(key, `${head}/${key}`, entryEditable, item),
						DictionaryScalar: dictionaryScalar, DictionaryEntry: true, ManagedInt32: managedInt32 });
				}
				continue;
			}
			if (value !== null && typeof value === "object") {
				const displayHint = "DisplayHint" in field ? field.DisplayHint : presentation?.DisplayHint;
				const first = rows.length;
				if (displayHint && AppendHintedAxes(rows, field.Name, head, value, displayHint)) {
					if (liveField) rows[first]!.LiveField = liveField;
					continue;
				}
				const copied = CopyValue(value);
				if (copied.Problem) {
					rows.push({ Name: field.Name, Declared: head, Editable: false, Text: copied.Problem.Message });
					continue;
				}
				Flatten(rows, field.Name, head, value, editable, listScalar, managedInt32, objectMembers);
				if (sourceCollection && rows.length > first) rows[first]!.SourceCollection = sourceCollection;
				if (editable && !authored && listScalar && Array.isArray(value) && !value.length) {
					rows[first]!.SourceEmptyList = true;
				}
				if (liveField) {
					if (rows.length === first) rows.push(FieldRow(field.Name, head, false, "{}"));
					rows[first]!.LiveField = liveField;
				}
				continue;
			}
			const row = FieldRow(field.Name, head, field.Editable, value);
			if (editable && value == null && objectMembers) row.CreateObject = true;
			if (managedType && "Slider" in field && field.Slider) {
				row.Kind = "number";
				row.Slider = { ...field.Slider, Type: managedType };
			} else if (presentation?.Slider && (value == null || typeof value === "number")) {
				row.Kind = "number";
				row.Slider = { ...presentation.Slider, Type: "System.Double" };
				if (liveField) row.LiveField = liveField;
			}
			if (liveField) row.LiveField = liveField;
			rows.push(row);
		}
	}
	return rows;
}

function AppendHintedAxes(
	rows: FInspectorRow[], name: string, head: string, value: object,
	hint: NonNullable<FManagedComponentMember["DisplayHint"]>,
): boolean {
	if (Array.isArray(value)) return false;
	const axes = hint === "Vector2" ? ["X", "Y"] : ["X", "Y", "Z"];
	const entries = Object.entries(value);
	if (entries.length !== axes.length) return false;
	const ordered = axes.map(axis => entries.find(([key]) => key.toUpperCase() === axis));
	if (ordered.some(entry => typeof entry?.[1] !== "number" || !Number.isFinite(entry[1]))) return false;

	// A presentation hint does not describe the CLR types of the nested members.
	for (const [index, axis] of axes.entries()) {
		const [key, number] = ordered[index]!;
		rows.push({ Name: `${name} ${axis}`, Declared: `${head}/${key}`, Kind: "number", Editable: false, Text: String(number) });
	}
	return true;
}

function ManagedCollectionScalar(collection: FManagedObjectMember["Collection"]): TInspectorListScalar | undefined {
	if (!collection) return undefined;
	if (collection.ElementType === "System.String") return "string";
	if (collection.ElementType === "System.Boolean") return "boolean";
	return "number";
}

function Flatten(rows: FInspectorRow[], name: string, head: string, value: object, editable: boolean, listScalar?: TInspectorListScalar, managedInt32 = false, objectMembers?: readonly FManagedObjectMember[]): void {
	if (Array.isArray(value)) {
		rows.push({ Name: name, Declared: head, Editable: false, Text: String(value.length), Append: editable, ...(listScalar ? { ListScalar: listScalar } : {}) });
		value.forEach((item, index) => {
			const declared = `${head}/${index}`;
			if (item !== null && typeof item === "object") Flatten(rows, `${name}[${index}]`, declared, item, editable);
			else {
				const row = FieldRow(`${name}[${index}]`, declared, editable, item as FInspectorJsonValue);
				if (editable) {
					row.Drop = true;
					if (listScalar) row.ListScalar = listScalar;
					if (managedInt32) row.ManagedInt32 = true;
					if (value.length > 1) row.ListMovement = { Up: index > 0, Down: index < value.length - 1 };
				}
				rows.push(row);
			}
		});
		return;
	}
	const entries = Object.entries(value);
	for (const member of objectMembers ?? []) {
		if (IsDictionaryKey(member.Name) && !Object.hasOwn(value, member.Name)) {
			entries.push([member.Name, undefined]);
		}
	}
	for (const [key, item] of entries) {
		const declared = `${head}/${key}`;
		const member = objectMembers?.find(candidate => candidate.Name === key);
		const label = `${name}.${key}`;
		if (editable && item == null && member?.Collection) {
			rows.push({ ...FieldRow(label, declared, true, item), CreateCollection: member.Collection.Kind });
		} else if (editable && item == null && member?.ObjectMembers) {
			rows.push({ ...FieldRow(label, declared, true, null), CreateObject: true });
		} else if (member?.EnumNames && (item == null || typeof item === "string" || typeof item === "number")) {
			rows.push({ ...FieldRow(label, declared, editable, item), Kind: "choice",
				EnumNames: member.EnumNames,
				Choices: [...(item == null ? [{ Value: "", Label: "Select value" }] : []),
					...member.EnumNames.map(name => ({ Value: name, Label: name }))] });
		} else if (item !== null && typeof item === "object") {
			const dictionary = member?.Collection?.Kind === "dictionary" ? member.Collection : undefined;
			const dictionaryScalar = ManagedCollectionScalar(dictionary);
			if (dictionaryScalar && !Array.isArray(item)) {
				const entries = Object.entries(item);
				rows.push({ Name: label, Declared: declared, Editable: false, DictionaryMutable: editable,
					Text: String(entries.length), DictionaryScalar: dictionaryScalar });
				for (const [key, value] of entries) {
					const canEdit = editable && IsDictionaryKey(key) && typeof value === dictionaryScalar;
					rows.push({ ...FieldRow(key, `${declared}/${key}`, canEdit, value as FInspectorJsonValue),
						DictionaryScalar: dictionaryScalar, DictionaryEntry: true,
						ManagedInt32: dictionary?.ElementType === "System.Int32" });
				}
				continue;
			}
			const list = member?.Collection?.Kind === "list" ? member.Collection : undefined;
			const scalar = ManagedCollectionScalar(list);
			const int32 = list?.ElementType === "System.Int32";
			const valid = !list || (Array.isArray(item) && item.every(entry => typeof entry === scalar
				&& (!int32 || (typeof entry === "number" && Number.isInteger(entry)
					&& entry >= -2147483648 && entry <= 2147483647))));
			Flatten(rows, label, declared, item, editable && valid && !dictionary, scalar, int32, member?.ObjectMembers);
		} else {
			const row = FieldRow(label, declared, editable && !member?.Collection, item as FInspectorJsonValue);
			if (member?.Type === "System.Boolean") {
				row.Kind = "choice";
				row.Choices = [{ Value: "", Label: "Select value" }, { Value: "true", Label: "True" }, { Value: "false", Label: "False" }];
				row.ManagedScalar = "boolean";
			} else if (member?.Type === "System.String") {
				row.ManagedScalar = "string";
			} else if (member?.Type === "System.Int32" || member?.Type === "System.Single" || member?.Type === "System.Double") {
				row.ManagedScalar = "number";
				row.ManagedInt32 = member.Type === "System.Int32";
				if (member.Type === "System.Single") row.ManagedSingle = true;
			}
			rows.push(row);
		}
	}
}

function ClassBody(source: string, name: string): string {
	const start = source.indexOf(`class ${name}`);
	if (start < 0) return "";
	const next = source.indexOf("class ", start + 6);
	return source.slice(start, next < 0 ? source.length : next);
}

function FieldRow(name: string, declared: string, editable: boolean, value: FInspectorJsonValue | undefined): FInspectorRow {
	const row: FInspectorRow = { Name: name, Declared: declared, Editable: editable, Text: TextOf(value) };
	if (typeof value === "boolean") row.Kind = "bool";
	return row;
}

function TextOf(value: FInspectorJsonValue | undefined): string {
	return value === undefined ? "" : String(value);
}

/** @deprecated Use FInspectorRow. */
export type { FInspectorRow as InspectorRow };

/** @deprecated Use FInspectorSource. */
export type InspectorSource = FInspectorSource;
