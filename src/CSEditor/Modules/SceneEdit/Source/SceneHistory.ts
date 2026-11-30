// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FInspectorJsonValue } from "../../Inspector/Source/Expose";
import type { FPreviewEdit } from "./PreviewGizmo";
import type { FTextComponent, FTextEntity } from "./SceneText";

export type FTransformPresence = Pick<FTextEntity, "bHasTransform" | "Position" | "Rotation" | "Scale">;

export interface FHierarchyPose { Position?: NonNullable<FTextEntity["Position"]>; Rotation?: NonNullable<FTextEntity["Rotation"]>; Parent?: string; }

function RemoveAdded(entity: FTextEntity, component: FTextComponent): boolean {
	for (let index = entity.Components.length - 1; index >= 0; index--) {
		const current = entity.Components[index];
		if (current?.Type === component.Type && current.Kind === component.Kind) {
			entity.Components.splice(index, 1);
			return true;
		}
	}
	return false;
}

export type FSceneHistoryStep = { Kind: "transform-presence"; Name: string; Before: FTransformPresence; After: FTransformPresence; } | { Kind: "preview"; Name: string; Before: FPreviewEdit; After: FPreviewEdit; } | { Kind: "parent"; Name: string; Before: FHierarchyPose; After: FHierarchyPose; } | {
	Kind: "move";
	Name: string;
	X: number;
	Z: number;
	NextX: number;
	NextZ: number;
} | {
	Kind: "position";
	Name: string;
	Before: [number, number, number];
	After: [number, number, number];
} | {
	Kind: "rotation";
	Name: string;
	Before: [number, number, number, number];
	After: [number, number, number, number];
} | {
	Kind: "pose";
	Name: string;
	BeforePosition: [number, number, number];
	BeforeRotation: [number, number, number, number];
	AfterPosition: [number, number, number];
	AfterRotation: [number, number, number, number];
} | {
	Kind: "order";
	Name: string;
	From: number;
	To: number;
} | {
	Kind: "rename";
	Before: string;
	After: string;
} | {
	Kind: "delete";
	Entity: FTextEntity;
	Index: number;
} | {
	Kind: "spawn";
	Entity: FTextEntity;
	Index: number;
	Previous: string;
} | {
	Kind: "add";
	Name: string;
	Component: FTextComponent;
} | {
	Kind: "remove";
	Name: string;
	Component: FTextComponent;
	Index: number;
} | {
	Kind: "field";
	Name: string;
	Type: string;
	Declared: string;
	Before: Record<string, FInspectorJsonValue>;
	After: Record<string, FInspectorJsonValue>;
};

/** Applies a recorded change and returns the selection after it succeeds. */
export function ApplyHistoryStep(entities: FTextEntity[], step: FSceneHistoryStep, forward: boolean): string | undefined {
	if (step.Kind === "rename") {
		const current = forward ? step.Before : step.After;
		const next = forward ? step.After : step.Before;
		const renamed = entities.find((entry) => entry.Name === current);
		if (!renamed) return undefined;
		renamed.Name = next;
		for (const row of entities) if (row.Parent === current) row.Parent = next;
		return next;
	}
	if (step.Kind === "order") {
		const from = forward ? step.From : step.To;
		const to = forward ? step.To : step.From;
		const moved = entities[from];
		if (!moved || moved.Name !== step.Name) return undefined;
		entities.splice(from, 1);
		entities.splice(to, 0, moved);
		return step.Name;
	}
	if (step.Kind === "delete" || step.Kind === "spawn") {
		const copy = JSON.parse(JSON.stringify(step.Entity)) as FTextEntity;
		const removing = step.Kind === "delete" ? forward : !forward;
		if (removing) {
			const index = entities.findIndex((entry) => entry.Name === step.Entity.Name);
			if (index < 0) return undefined;
			entities.splice(index, 1);
			if (step.Kind === "spawn") {
				if (entities.some((entry) => entry.Name === step.Previous)) return step.Previous;
				return entities[Math.max(0, index - 1)]?.Name ?? "";
			}
			return entities[Math.min(index, entities.length - 1)]?.Name ?? "";
		}
		entities.splice(Math.min(step.Index, entities.length), 0, copy);
		return copy.Name;
	}
	const entity = entities.find((entry) => entry.Name === step.Name);
	if (!entity) return undefined;
	if (step.Kind === "transform-presence") {
		delete entity.bHasTransform;
		delete entity.Position;
		delete entity.Rotation;
		delete entity.Scale;
		Object.assign(entity, structuredClone(forward ? step.After : step.Before));
	} else if (step.Kind === "parent") {
		const pose = forward ? step.After : step.Before;
		delete entity.Parent;
		delete entity.Position;
		delete entity.Rotation;
		if (pose.Parent) entity.Parent = pose.Parent;
		if (pose.Position) entity.Position = [...pose.Position];
		if (pose.Rotation) entity.Rotation = [...pose.Rotation];
	} else if (step.Kind === "move") {
		if (!entity.Position) return undefined;
		entity.Position = [forward ? step.NextX : step.X, entity.Position[1], forward ? step.NextZ : step.Z];
	} else if (step.Kind === "position") {
		if (!entity.Position) return undefined;
		entity.Position = forward ? [...step.After] as [number, number, number] : [...step.Before] as [number, number, number];
	} else if (step.Kind === "rotation") {
		entity.Rotation = forward ? [...step.After] as [number, number, number, number] : [...step.Before] as [number, number, number, number];
	} else if (step.Kind === "pose") {
		entity.Position = forward ? [...step.AfterPosition] as [number, number, number] : [...step.BeforePosition] as [number, number, number];
		entity.Rotation = forward ? [...step.AfterRotation] as [number, number, number, number] : [...step.BeforeRotation] as [number, number, number, number];
	} else if (step.Kind === "preview") {
		const edit = forward ? step.After : step.Before;
		if (step.After.Position) {
			if (edit.Position) entity.Position = [...edit.Position];
			else delete entity.Position;
		}
		if (edit.Size) entity.Size = [...edit.Size];
		if (edit.Scale) entity.Scale = [...edit.Scale];
		if (step.After.Rotation) {
			if (edit.Rotation) entity.Rotation = [...edit.Rotation];
			else delete entity.Rotation;
		}
	} else if (step.Kind === "add") {
		if (forward) entity.Components.push(JSON.parse(JSON.stringify(step.Component)) as FTextComponent);
		else if (!RemoveAdded(entity, step.Component)) return undefined;
	} else if (step.Kind === "remove") {
		const copy = JSON.parse(JSON.stringify(step.Component)) as FTextComponent;
		if (forward) {
			if (entity.Components[step.Index]?.Type === step.Component.Type && entity.Components[step.Index]?.Kind === step.Component.Kind) {
				entity.Components.splice(step.Index, 1);
			} else if (!RemoveAdded(entity, step.Component)) return undefined;
		} else {
			entity.Components.splice(Math.min(step.Index, entity.Components.length), 0, copy);
		}
	} else {
		const component = entity.Components.find((entry) => entry.Type === step.Type);
		if (!component) return undefined;
		component.Props = JSON.parse(JSON.stringify(forward ? step.After : step.Before)) as Record<string, FInspectorJsonValue>;
	}
	return step.Name;
}

/** Keeps the undo and redo journal for the open scene. */
export class CSSceneHistory {
	private _undo: FSceneHistoryStep[] = [];
	private _redo: FSceneHistoryStep[] = [];

	public constructor(private readonly _apply: (step: FSceneHistoryStep, forward: boolean) => boolean) {}

	public Record(step: FSceneHistoryStep): void {
		this._undo.push(step);
		this._redo.length = 0;
	}

	public CanUndo(): boolean { return this._undo.length > 0; }
	public CanRedo(): boolean { return this._redo.length > 0; }

	public Undo(): FSceneHistoryStep | undefined {
		const step = this._undo.pop();
		if (!step || !this._apply(step, false)) return undefined;
		this._redo.push(step);
		return step;
	}

	public Redo(): FSceneHistoryStep | undefined {
		const step = this._redo.pop();
		if (!step || !this._apply(step, true)) return undefined;
		this._undo.push(step);
		return step;
	}

	public Snapshot(): { Undo: readonly FSceneHistoryStep[]; Redo: readonly FSceneHistoryStep[] } {
		return { Undo: this._undo, Redo: this._redo };
	}

	public Restore(undo: readonly FSceneHistoryStep[], redo: readonly FSceneHistoryStep[]): void {
		this._undo = [...undo];
		this._redo = [...redo];
	}
}

/** @deprecated Use CSSceneHistory. */
export { CSSceneHistory as SceneHistory };

/** @deprecated Use FHierarchyPose. */
export type { FHierarchyPose as HierarchyPose };

/** @deprecated Use FSceneHistoryStep. */
export type HistoryStep = FSceneHistoryStep;
