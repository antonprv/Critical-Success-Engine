// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DefaultComponentDisplayName } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentNames";
import { ERendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import { EntityPreset, type EEntityPreset } from "./EntityPresets";
import { EditorModelUrl } from "./EditorModel";
import { NextFreeName } from "./SceneClipboard";
import type { CSSceneHistory } from "./SceneHistory";
import type { FTextEntity, FTextScene } from "./SceneText";

/** Applies structural edits to the open scene and records them for undo. */
export class CSSceneEntityEdits {
	public constructor(
		private readonly _scene: FTextScene,
		private readonly _history: CSSceneHistory,
		private readonly _selected: () => string,
		private readonly _select: (name: string) => void,
	) {}

	/** Creates an entity from a preset in one undo step. */
	public Create(preset: EEntityPreset = "empty", mapEntity = false): string {
		if (preset === "group" && !mapEntity) return "Create a group in a map or edit the scene in Code.";
		const seed = EntityPreset(preset);
		const name = NextFreeName(this._scene.Entities.map((entry) => entry.Name), seed.Name);
		const index = this._scene.Entities.length;
		const place: [number, number, number] = [index, 0, 0];
		const entity: FTextEntity = {
			Name: name, Components: seed.Components,
			...(preset === "group" ? { bHasTransform: false } : { Position: place }),
			...(mapEntity ? { bMapEntity: true } : {}),
		};
		if (mapEntity) for (const component of entity.Components) component.Type = DefaultComponentDisplayName(component.Type);
		this._scene.Entities.push(entity);
		this._history.Record({
			Kind: "spawn",
			Entity: structuredClone(entity),
			Index: index,
			Previous: this._selected(),
		});
		this._select(name);
		return `${name} added`;
	}

	/** Adds a project model at the origin and records one undo step. */
	public PlaceModel(path: string): string {
		const slash = path.lastIndexOf("/");
		const root = path.slice(0, slash + 1), filename = path.slice(slash + 1);
		const stem = filename.replace(/\.(gltf|glb)$/i, "");
		if (!stem.trim() || !EditorModelUrl(root, filename)) return "Choose a model in Content.";
		const name = NextFreeName(this._scene.Entities.map((entry) => entry.Name), stem);
		const entity: FTextEntity = { Name: name, Position: [0, 0, 0], Components: [{ Kind: "comp", Type: "MeshRenderer", Props: { Mesh: { shape: ERendMesh.Gltf, rootUrl: root, sceneFilename: filename } } }] };
		const index = this._scene.Entities.length;
		this._scene.Entities.push(entity);
		this._history.Record({ Kind: "spawn", Entity: JSON.parse(JSON.stringify(entity)) as FTextEntity, Index: index, Previous: this._selected() });
		this._select(name);
		return `${name} added`;
	}

	/** Deletes the selected entity. Undo restores it at the same index. */
	public Delete(): string {
		const index = this._scene.Entities.findIndex((entry) => entry.Name === this._selected());
		const entity = this._scene.Entities[index];
		if (!entity) return "Select an entity first.";
		if (this._scene.Entities.some((row) => row.Parent === entity.Name)) return "Move the children before deleting their parent.";
		const copy = JSON.parse(JSON.stringify(entity)) as FTextEntity;
		this._scene.Entities.splice(index, 1);
		this._history.Record({ Kind: "delete", Entity: copy, Index: index });
		this._select(this._scene.Entities[Math.min(index, this._scene.Entities.length - 1)]?.Name ?? "");
		return `${copy.Name} deleted`;
	}

	/** Moves the selected entity one place up or down in the graph. */
	public Reorder(delta: -1 | 1): string {
		const index = this._scene.Entities.findIndex((entry) => entry.Name === this._selected());
		const entity = this._scene.Entities[index];
		if (!entity) return "Select an entity first.";
		const next = index + delta;
		if (next < 0 || next >= this._scene.Entities.length) return `${entity.Name} stayed`;
		this._scene.Entities.splice(index, 1);
		this._scene.Entities.splice(next, 0, entity);
		this._history.Record({ Kind: "order", Name: entity.Name, From: index, To: next });
		return `${entity.Name} moved in the list`;
	}

	/** Renames the selected entity. An empty or duplicate name is refused. */
	public Rename(next: string): string {
		const entity = this._scene.Entities.find((entry) => entry.Name === this._selected());
		if (!entity) return "Select an entity first.";
		const name = next.trim();
		if (!name) return "Name needs text.";
		if (name === entity.Name) return `Name set to ${name}`;
		if (this._scene.Entities.some((entry) => entry.Name === name)) return "That name is already used.";
		const before = entity.Name;
		entity.Name = name;
		for (const row of this._scene.Entities) if (row.Parent === before) row.Parent = name;
		this._select(name);
		this._history.Record({ Kind: "rename", Before: before, After: name });
		return `Name set to ${name}`;
	}
}

/** @deprecated Use CSSceneEntityEdits. */
export { CSSceneEntityEdits as SceneEntityEdits };
