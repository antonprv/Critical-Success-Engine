// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSSceneHistory } from "./SceneHistory";
import type { FTextEntity, FTextScene } from "./SceneText";
import { SceneWorldPose } from "./SceneWorldPose";

/** Copies scene entities and inserts copies as undoable spawns. */
export class CSSceneClipboard {
	private _clip: FTextEntity | null = null;

	public constructor(
		private readonly _scene: FTextScene,
		private readonly _history: CSSceneHistory,
		private readonly _entity: () => FTextEntity | undefined,
		private readonly _selected: () => string,
		private readonly _select: (name: string) => void,
	) {}

	public get Name(): string | undefined {
		return this._clip?.Name;
	}

	/** Remembers the selected entity for Paste. */
	public Copy(): string {
		const entity = this._entity();
		if (!entity) return "Select an entity first.";
		this._clip = JSON.parse(JSON.stringify(entity)) as FTextEntity;
		if (entity.Parent) {
			delete this._clip.Parent;
			if (entity.bHasTransform !== false) {
				const pose = SceneWorldPose(this._scene.Entities, entity);
				this._clip.Position = pose.Position.ToTuple();
				this._clip.Rotation = pose.Rotation.ToTuple();
			}
		}
		return `${entity.Name} copied`;
	}

	public CanPaste(): boolean {
		return this._clip !== null;
	}

	/** Inserts the copied entity after the selection, one unit further on X. */
	public Paste(): string {
		if (!this._clip) return "Copy an entity first.";
		const copy = JSON.parse(JSON.stringify(this._clip)) as FTextEntity;
		copy.Name = NextFreeName(this._scene.Entities.map((entry) => entry.Name), copy.Name);
		delete copy.LocalId;
		if (copy.Position) copy.Position = [copy.Position[0] + 1, copy.Position[1], copy.Position[2]];
		const selected = this._scene.Entities.findIndex((entry) => entry.Name === this._selected());
		const index = selected < 0 ? this._scene.Entities.length : selected + 1;
		const previous = this._selected();
		this._scene.Entities.splice(index, 0, copy);
		this._history.Record({
			Kind: "spawn",
			Entity: JSON.parse(JSON.stringify(copy)) as FTextEntity,
			Index: index,
			Previous: previous,
		});
		this._select(copy.Name);
		return `${copy.Name} pasted`;
	}

	/** Copies the selected entity under the next free "Name N". */
	public Duplicate(): string {
		const entity = this._entity();
		if (!entity) return "Select an entity first.";
		const copy = JSON.parse(JSON.stringify(entity)) as FTextEntity;
		copy.Name = NextCopyName(this._scene.Entities.map((entry) => entry.Name), entity.Name);
		delete copy.LocalId;
		if (copy.Position) copy.Position = [copy.Position[0] + 1, copy.Position[1], copy.Position[2]];
		const index = this._scene.Entities.findIndex((entry) => entry.Name === entity.Name) + 1;
		this._scene.Entities.splice(index, 0, copy);
		this._history.Record({
			Kind: "spawn",
			Entity: JSON.parse(JSON.stringify(copy)) as FTextEntity,
			Index: index,
			Previous: entity.Name,
		});
		this._select(copy.Name);
		return `${copy.Name} duplicated`;
	}
}

export function NextFreeName(names: readonly string[], base: string): string {
	if (!names.includes(base)) return base;
	return NextCopyName(names, base);
}

function NextCopyName(names: readonly string[], base: string): string {
	const stem = base.replace(/ \d+$/, "");
	const taken = new Set(names);
	let number = 2;
	while (taken.has(`${stem} ${number}`)) number += 1;
	return `${stem} ${number}`;
}

/** @deprecated Use CSSceneClipboard. */
export { CSSceneClipboard as SceneClipboard };
