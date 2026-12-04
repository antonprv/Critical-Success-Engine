// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FInspectorJsonValue } from "../../Inspector/Source/Expose";
import { AddComponent, RenderOwnershipOf, type FSceneComponentKind, type TRenderComponentSources } from "./Components";
import { IsDictionaryKey } from "../../Inspector/Source/Expose";
import type { FInspectorRow } from "./InspectorRows";
import type { CSSceneHistory } from "./SceneHistory";
import type { FTextComponent, FTextEntity, FTextScene } from "./SceneText";
import { CollisionRemovalConflict, CollisionRenderers, IsCollisionBody } from "./CollisionAuthoring";
import { ResolveMapMesh } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import { IsMapModelPath } from "../../../../CSEngine/Core/Source/Engine/Projects/MapModelPath";

/** Applies component edits from the inspector and records their history. */
export class CSSceneComponentEdits {
	public constructor(
		private readonly _scene: FTextScene,
		private readonly _selected: () => FTextEntity | undefined,
		private readonly _rows: () => FInspectorRow[],
		private readonly _history: CSSceneHistory,
		private readonly _renderSources?: TRenderComponentSources,
	) {}

	public Edit(declared: string, text: string, label: string, literal = false, enumValue?: string | number | boolean): string {
		let value = enumValue ?? (literal ? text : ParseText(text));
		if (value === undefined) return `${label} needs a number or text.`;
		const slash = declared.indexOf("/");
		const head = slash < 0 ? declared : declared.slice(0, slash);
		const rest = slash < 0 ? [] : declared.slice(slash + 1).split("/");
		const dot = head.lastIndexOf(".");
		const type = head.slice(0, dot);
		const field = head.slice(dot + 1);
		const entity = this._selected();
		const component = entity?.Components.find((entry) => entry.Type === type);
		if (!entity || !component) return "That field is not on this entity.";
		if (entity.bMapEntity && IsCollisionBody(component, this._renderSources)) {
			if (field === "CollisionMode" && value !== "Simple" && value !== "Convex") return "Choose Simple or Convex.";
			if (field === "ShowCollision" && typeof value !== "boolean") return "Show collision is on or off.";
			if (field === "CollisionShape" && value !== "" && !IsMapModelPath(value) && !ResolveMapMesh(value, "")) return "Choose a preset or a .gltf model in Content.";
			if (field === "CollisionRenderer") {
				if (value === "") value = null;
				else if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= CollisionRenderers(entity, this._renderSources).length) return "Choose a renderer from this entity.";
			}
		}
		const renderOwner = RenderOwnershipOf(component, this._renderSources);
		if (entity.bMapEntity && renderOwner === "Mesh Renderer") {
			if (field === "Preset" && value !== "" && !ResolveMapMesh(value, "")) return "Choose a mesh preset.";
			if (field === "Model" && value !== "" && !ResolveMapMesh("Box", typeof value === "string" ? value : "invalid")) return "Choose a .gltf model in Content.";
		}
		if (field === "Color" && renderOwner === "Material" && (entity.bMapEntity || type === "CMaterial")
			&& (!Array.isArray(value) || value.length !== 3 || !value.every((channel) => typeof channel === "number" && channel >= 0 && channel <= 1))) {
			return "Choose a valid material color.";
		}
		const source = rest.length === 1 ? this.CopySourceCollectionInternal(component, field, head) : undefined;
		const root = source ?? component.Props[field];
		if (rest.length > 0 && (root === null || typeof root !== "object"
			|| (source && !Object.hasOwn(source, rest[0]!)))) return "That field is not on this entity.";
		if (source && !Array.isArray(source) && !IsDictionaryKey(rest[0]!)) return "Invalid dictionary key.";
		const before = JSON.parse(JSON.stringify(component.Props)) as Record<string, FInspectorJsonValue>;
		if (rest.length === 0) component.Props[field] = value;
		else {
			WriteAt(root as object, rest, value);
			if (source) component.Props[field] = source;
		}
		const after = JSON.parse(JSON.stringify(component.Props)) as Record<string, FInspectorJsonValue>;
		if (JSON.stringify(before) !== JSON.stringify(after)) {
			this._history.Record({ Kind: "field", Name: entity.Name, Type: type, Declared: declared, Before: before, After: after });
		}
		return `${label} set to ${text}`;
	}

	/** Copies the last item of an editable list, or adds an empty text item. */
	public Append(declared: string): string {
		const found = this.ListAtInternal(declared, false);
		if (typeof found === "string") return found;
		const before = JSON.parse(JSON.stringify(found.Component.Props)) as Record<string, FInspectorJsonValue>;
		let next: FInspectorJsonValue = found.ListScalar === "number" ? 0 : found.ListScalar === "boolean" ? false : "";
		if (found.List.length > 0) {
			try { next = JSON.parse(JSON.stringify(found.List[found.List.length - 1])) as FInspectorJsonValue; }
			catch { return `${found.Name} cannot be extended.`; }
		}
		found.List.push(next);
		if (found.CreateField !== undefined) found.Component.Props[found.CreateField] = found.List;
		this.RememberInternal(found.Component, found.Type, declared, before);
		return `${found.Name} extended`;
	}

	/** Removes one item from an editable list. */
	public DropItem(declared: string): string {
		const found = this.ListAtInternal(declared, true);
		if (typeof found === "string") return found;
		const before = JSON.parse(JSON.stringify(found.Component.Props)) as Record<string, FInspectorJsonValue>;
		found.List.splice(found.Index, 1);
		if (found.CreateField !== undefined) found.Component.Props[found.CreateField] = found.List;
		this.RememberInternal(found.Component, found.Type, declared, before);
		return `${found.Name} removed`;
	}

	public ChangeDictionaryEntry(declared: string, key: string, add: boolean): string {
		if (!IsDictionaryKey(key)) return "Invalid dictionary key.";
		const row = this._rows().find(entry => entry.Declared === declared);
		if (!row?.DictionaryMutable || !row.DictionaryScalar || row.DictionaryEntry) return "That dictionary cannot be edited.";
		const dot = declared.lastIndexOf(".");
		const type = declared.slice(0, dot);
		const [field, ...path] = declared.slice(dot + 1).split("/") as [string, ...string[]];
		const component = this._selected()?.Components.find(entry => entry.Type === type);
		const source = path.length === 0 && component ? this.CopySourceCollectionInternal(component, field, declared) : undefined;
		const empty = path.length === 0 && add && row.SourceEmptyDictionary && component && !Object.hasOwn(component.Props, field);
		let dictionary = source ?? (empty ? {} : component?.Props[field]);
		for (const segment of path) {
			if (!dictionary || typeof dictionary !== "object" || Array.isArray(dictionary)
				|| !Object.hasOwn(dictionary, segment)) return "That dictionary is not on this entity.";
			dictionary = dictionary[segment];
		}
		if (!component || !dictionary || typeof dictionary !== "object" || Array.isArray(dictionary)) {
			return "That dictionary is not on this entity.";
		}
		const exists = Object.hasOwn(dictionary, key);
		if (add && exists) return "That dictionary key already exists.";
		if (!add && !exists) return "That dictionary key does not exist.";
		const before = JSON.parse(JSON.stringify(component.Props)) as Record<string, FInspectorJsonValue>;
		if (add) dictionary[key] = row.DictionaryScalar === "number" ? 0 : row.DictionaryScalar === "boolean" ? false : "";
		else delete dictionary[key];
		if (source || empty) component.Props[field] = dictionary;
		this.RememberInternal(component, type, declared, before);
		return add ? "Dictionary entry added." : "Dictionary entry removed.";
	}

	/** Moves an editable item one position without converting its value. */
	public MoveListItem(declared: string, direction: -1 | 1): string {
		const found = this.ListAtInternal(declared, true);
		if (typeof found === "string") return found;
		const destination = found.Index + direction;
		if (destination < 0 || destination >= found.List.length) return "Cannot move outside the list.";
		const before = JSON.parse(JSON.stringify(found.Component.Props)) as Record<string, FInspectorJsonValue>;
		const current = found.List[found.Index]!;
		found.List[found.Index] = found.List[destination]!;
		found.List[destination] = current;
		if (found.CreateField !== undefined) found.Component.Props[found.CreateField] = found.List;
		this.RememberInternal(found.Component, found.Type, declared, before);
		return `${found.Name} moved`;
	}

	/** Finds an editable list. Item paths end with a numeric index. */
	private ListAtInternal(declared: string, item: boolean): string | {
		Name: string;
		Type: string;
		Component: FTextComponent;
		List: FInspectorJsonValue[];
		Index: number;
		ListScalar?: FInspectorRow["ListScalar"];
		CreateField?: string;
	} {
		if (!this._selected()) return "Select an entity first.";
		const slash = declared.lastIndexOf("/");
		const indexText = item ? declared.slice(slash + 1) : "";
		const head = item ? declared.slice(0, slash) : declared;
		if (item && (slash < 0 || !/^\d+$/.test(indexText))) return "That list is not on this entity.";
		const row = this._rows().find((entry) => entry.Declared === (item ? declared : head));
		if (!row) return "That list is not on this entity.";
		if (item && !row.Drop) return `${row.Name} is visible and cannot be edited.`;
		if (!item && !row.Append) return `${row.Name} is visible and cannot be extended.`;
		const dot = head.lastIndexOf(".");
		if (dot < 0) return "That list is not on this entity.";
		const type = head.slice(0, dot);
		const fieldPath = head.slice(dot + 1).split("/");
		const component = this._selected()?.Components.find((entry) => entry.Type === type);
		if (!component) return "That list is not on this entity.";
		const field = fieldPath[0]!;
		if (!item && row.SourceEmptyList && fieldPath.length === 1 && !Object.hasOwn(component.Props, field)) {
			return { Name: row.Name, Type: type, Component: component, List: [], Index: -1,
				ListScalar: row.ListScalar, CreateField: field };
		}
		const source = fieldPath.length === 1 ? this.CopySourceCollectionInternal(component, field, head) : undefined;
		let cursor: unknown = source ?? component.Props[field];
		for (let step = 1; step < fieldPath.length; step++) {
			if (cursor === null || typeof cursor !== "object") return "That list is not on this entity.";
			const key = fieldPath[step]!;
			cursor = Array.isArray(cursor) ? cursor[Number(key)] : (cursor as Record<string, unknown>)[key];
		}
		if (!Array.isArray(cursor)) return "That list is not on this entity.";
		const index = item ? Number(indexText) : -1;
		if (item && (index < 0 || index >= cursor.length)) return "That list is not on this entity.";
		return { Name: row.Name, Type: type, Component: component, List: cursor as FInspectorJsonValue[], Index: index,
			ListScalar: row.ListScalar, ...(source ? { CreateField: field } : {}) };
	}

	private CopySourceCollectionInternal(component: FTextComponent, field: string, declared: string): FInspectorRow["SourceCollection"] {
		if (Object.hasOwn(component.Props, field)) return undefined;
		const value = this._rows().find(row => row.Declared === declared)?.SourceCollection;
		if (value) return Array.isArray(value) ? [...value] : { ...value };
		return undefined;
	}

	/** Records a list mutation after it succeeds. */
	private RememberInternal(component: FTextComponent, type: string, declared: string, before: Record<string, FInspectorJsonValue>): void {
		const after = JSON.parse(JSON.stringify(component.Props)) as Record<string, FInspectorJsonValue>;
		this._history.Record({ Kind: "field", Name: this._selected()!.Name, Type: type, Declared: declared, Before: before, After: after });
	}

	public Add(name: string, catalog: FSceneComponentKind[]): string {
		const entity = this._selected();
		if (!entity) return "Select an entity first.";
		const added = AddComponent(entity, catalog, name);
		if (!added.Entity) return added.Error;
		// AddComponent appends the new component to the returned entity.
		const component = added.Entity.Components[added.Entity.Components.length - 1]!;
		const index = this._scene.Entities.findIndex((entry) => entry.Name === entity.Name);
		this._scene.Entities[index] = added.Entity;
		this._history.Record({ Kind: "add", Name: entity.Name, Component: component });
		return `${name} added`;
	}

	/** Removes one component from the selected entity. Undo puts it back at the same index. */
	public Remove(type: string): string {
		const entity = this._selected();
		if (!entity) return "Select an entity first.";
		const index = entity.Components.findIndex((entry) => entry.Type === type);
		if (index < 0) return "That component is not on this entity.";
		const component = entity.Components[index]!;
		const conflict = CollisionRemovalConflict(entity, component, this._renderSources);
		if (conflict) return conflict;
		entity.Components.splice(index, 1);
		this._history.Record({
			Kind: "remove",
			Name: entity.Name,
			Component: JSON.parse(JSON.stringify(component)) as FTextComponent,
			Index: index,
		});
		return `${type} removed`;
	}
}

function WriteAt(root: object, path: string[], value: FInspectorJsonValue): void {
	let cursor: unknown = root;
	for (let index = 0; index < path.length - 1; index++) {
		const key = path[index]!;
		cursor = Array.isArray(cursor) ? cursor[Number(key)] : (cursor as Record<string, unknown>)[key];
	}
	const last = path[path.length - 1]!;
	if (Array.isArray(cursor)) cursor[Number(last)] = value;
	else (cursor as Record<string, FInspectorJsonValue>)[last] = value;
}

function ParseText(text: string): FInspectorJsonValue | undefined {
	if (text === "true" || text === "false") return text === "true";
	if (text !== "" && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
	if (text.startsWith("{") || text.startsWith("[")) {
		try { return JSON.parse(text) as FInspectorJsonValue; }
		catch { return undefined; }
	}
	return text;
}

/** @deprecated Use CSSceneComponentEdits. */
export { CSSceneComponentEdits as SceneComponentEdits };
