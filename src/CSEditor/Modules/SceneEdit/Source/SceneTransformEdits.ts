// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FQuat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { FVec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import type { FInspectorRow } from "./InspectorRows";
import type { FPreviewEdit } from "./PreviewGizmo";
import type { FHierarchyPose, FSceneHistoryStep, CSSceneHistory, FTransformPresence } from "./SceneHistory";
import type { FTextComponent, FTextEntity, FTextScene } from "./SceneText";
import { SceneWorldPose } from "./SceneWorldPose";
import { DegreesFromQuaternion, IdentityRotation, IsUnitQuaternion, QuaternionFromDegrees, type FQuatTuple } from "./Orientation";
import {
	BlenderToLegacyExtents, BlenderToLegacyRotation, BlenderToLegacyVector,
	LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";

const EmptyPosition: [number, number, number] = [0, 0, 0];

/** Applies local and world-space transform edits and records their history. */
export class CSSceneTransformEdits {
	public constructor(
		private readonly _scene: FTextScene,
		private readonly _history: CSSceneHistory,
		private readonly _entity: () => FTextEntity | undefined,
		private readonly _rows: () => FInspectorRow[],
		private readonly _select: (name: string) => void,
		private readonly _apply: (step: FSceneHistoryStep) => void,
		private readonly _requiresTransform: (component: FTextComponent) => boolean = () => true,
	) {}

	/** A missing or ambiguous component descriptor cannot authorize removing a pose. */
	public RemovalConflict(entity: FTextEntity): string | undefined {
		const required = entity.Components.find(component => this._requiresTransform(component));
		if (required) return required.Type + " requires Transform.";
		if (entity.Parent || this._scene.Entities.some(row => row.Parent === entity.Name)) {
			return "Move the parent or children before removing Transform.";
		}
		return undefined;
	}

	/** Map presence changes are atomic; legacy source structure remains Code-only. */
	public SetTransformPresence(present: boolean): string {
		const entity = this._entity();
		if (!entity) return "Select an entity first.";
		if (!entity.bMapEntity) return "Change Transform presence in Code.";
		if ((entity.bHasTransform !== false) === present) return present ? "Transform already present." : "Transform already absent.";
		if (!present) {
			const conflict = this.RemovalConflict(entity);
			if (conflict) return conflict;
		}
		const before: FTransformPresence = {
			...(entity.bHasTransform !== undefined ? { bHasTransform: entity.bHasTransform } : {}),
			...(entity.Position ? { Position: [...entity.Position] } : {}),
			...(entity.Rotation ? { Rotation: [...entity.Rotation] } : {}),
			...(entity.Scale ? { Scale: [...entity.Scale] } : {}),
		};
		const after: FTransformPresence = present
			? { bHasTransform: true, Position: [0, 0, 0], Scale: [1, 1, 1] }
			: { bHasTransform: false };
		const step: FSceneHistoryStep = { Kind: "transform-presence", Name: entity.Name, Before: before, After: after };
		this._apply(step);
		this._history.Record(step);
		return present ? "Transform added" : "Transform removed";
	}

	/** Moves an entity in the ground plane. Y stays as it was. */
	public Move(name: string, x: number, z: number): string {
		const entity = this._scene.Entities.find((entry) => entry.Name === name);
		if (entity?.bHasTransform === false) return "That entity has no Transform.";
		if (!entity?.Position) return "That entity has no position.";
		if (!Number.isFinite(x) || !Number.isFinite(z)) return "That position is not a number.";
		if (entity.Parent) {
			this._select(name);
			return this.EditWorldPreview({ Name: name, Position: [x, SceneWorldPose(this._scene.Entities, entity).Position.Y, z] });
		}
		if (entity.Position[0] !== x || entity.Position[2] !== z) {
			this._history.Record({ Kind: "move", Name: name, X: entity.Position[0], Z: entity.Position[2], NextX: x, NextZ: z });
			entity.Position = [x, entity.Position[1], z];
		}
		this._select(name);
		return `${name} moved`;
	}

	/** One gesture contributes one undo entry, regardless of pointer updates. */
	public EditPreview(edit: FPreviewEdit): string {
		return this.ApplyTransformInternal(edit);
	}

	public ApplyInspectorTransform(fields: Readonly<Record<string, string>>): string {
		const edit: FPreviewEdit = { Name: this._entity()?.Name ?? "" };
		for (const axis of ["Position", "Rotation", "Size", "Scale"] as const) {
			const rows = this._rows().filter((row) => row.Editable && row.Declared.startsWith(`Transform.${axis}/`));
			if (rows.length !== 3 || !rows.some((row) => Object.hasOwn(fields, row.Declared))) continue;
			const values: [number, number, number] = [0, 0, 0];
			for (const [index, row] of rows.entries()) {
				const text = (fields[row.Declared] ?? row.Text).trim();
				const value = Number(text);
				if (!text || !Number.isFinite(value)) return `${row.Name} needs a number.`;
				if ((axis === "Size" || axis === "Scale") && value <= 0) return `${axis} must be greater than zero.`;
				values[index] = value;
			}
			if (axis === "Rotation") edit.Rotation = BlenderToLegacyRotation(QuaternionFromDegrees(values));
			else if (axis === "Position") edit.Position = BlenderToLegacyVector(values);
			else if (axis === "Scale") edit.Scale = BlenderToLegacyExtents(values);
			else edit.Size = BlenderToLegacyExtents(values);
		}
		return this.ApplyTransformInternal(edit, true);
	}

	private ApplyTransformInternal(edit: FPreviewEdit, inspector = false): string {
		const entity = this._entity();
		if (entity?.bHasTransform === false) return "That entity has no Transform.";
		if (!entity || entity.Name !== edit.Name || (!inspector && !entity.Position)) return "Select an object in Preview.";
		const before: FPreviewEdit = { Name: entity.Name };
		const after: FPreviewEdit = { Name: entity.Name };
		if (edit.Position && edit.Position.length === 3 && edit.Position.every(Number.isFinite)
			&& !sameTriple(entity.Position ?? EmptyPosition, edit.Position)) {
			if (entity.Position) before.Position = [...entity.Position];
			after.Position = [...edit.Position];
		}
		if (edit.Rotation && IsUnitQuaternion(edit.Rotation)
			&& !entity.Pending?.some((field) => field.Key === "rotation")
			&& !sameQuat(entity.Rotation ?? IdentityRotation, edit.Rotation)) {
			if (entity.Rotation) before.Rotation = [...entity.Rotation];
			after.Rotation = [...edit.Rotation];
		}
		if (edit.Size && entity.Size && edit.Size.length === 3 && edit.Size.every((n) => Number.isFinite(n) && n > 0)
			&& !sameTriple(entity.Size, edit.Size)) {
			before.Size = [...entity.Size];
			after.Size = [...edit.Size];
		}
		if (edit.Scale && edit.Scale.length === 3 && edit.Scale.every((n) => Number.isFinite(n) && n > 0)
			&& !sameTriple(entity.Scale ?? [1, 1, 1], edit.Scale)) {
			before.Scale = [...(entity.Scale ?? [1, 1, 1])];
			after.Scale = [...edit.Scale];
		}
		if (!after.Position && !after.Rotation && !after.Size && !after.Scale) return "Transform unchanged.";
		const step: FSceneHistoryStep = { Kind: "preview", Name: entity.Name, Before: before, After: after };
		this._apply(step);
		this._history.Record(step);
		return `${entity.Name} transformed`;
	}

	public Reparent(name: string, parentName: string): string {
		const entity = this._scene.Entities.find((row) => row.Name === name);
		const parent = this._scene.Entities.find((row) => row.Name === parentName);
		if (!entity || (parentName && !parent)) return "Choose a parent in this scene.";
		if (entity.bHasTransform === false) return "That entity has no Transform; group reparenting is not supported yet.";
		if ((entity.Parent ?? "") === parentName) return "Parent unchanged.";
		if ([entity, parent].some((row) => row?.Pending?.some((field) => field.Key === "position" || field.Key === "rotation"))) {
			return "Edit the computed transform in Code before changing its parent.";
		}
		for (let ancestor = parent; ancestor; ancestor = this._scene.Entities.find((row) => row.Name === ancestor.Parent)) {
			if (ancestor === entity) return "An entity cannot be parented to itself or its descendants.";
		}
		const world = SceneWorldPose(this._scene.Entities, entity);
		const basis = SceneWorldPose(this._scene.Entities, parent);
		const inverse = basis.Rotation.Inverse();
		const before: FHierarchyPose = {
			...(entity.Parent ? { Parent: entity.Parent } : {}),
			...(entity.Position ? { Position: [...entity.Position] } : {}),
			...(entity.Rotation ? { Rotation: [...entity.Rotation] } : {}),
		};
		const after: FHierarchyPose = {
			...(parent ? { Parent: parent.Name } : {}),
			Position: inverse.Rotate(world.Position.Sub(basis.Position)).ToTuple(),
			Rotation: inverse.Mul(world.Rotation).Normalized().ToTuple(),
		};
		const step: FSceneHistoryStep = { Kind: "parent", Name: name, Before: before, After: after };
		this._apply(step);
		this._history.Record(step);
		return parent ? `${name} parented to ${parent.Name}` : `${name} moved to scene root`;
	}

	public EditWorldPreview(edit: FPreviewEdit): string {
		const entity = this._scene.Entities.find((row) => row.Name === edit.Name);
		if (!entity?.Parent) return this.EditPreview(edit);
		const basis = SceneWorldPose(this._scene.Entities, this._scene.Entities.find((row) => row.Name === entity.Parent));
		const inverse = basis.Rotation.Inverse();
		return this.EditPreview({
			...edit,
			...(edit.Position ? { Position: inverse.Rotate(FVec3.FromTuple(edit.Position).Sub(basis.Position)).ToTuple() } : {}),
			...(edit.Rotation ? { Rotation: inverse.Mul(FQuat.FromTuple(edit.Rotation)).Normalized().ToTuple() } : {}),
		});
	}

	/** Writes one Position axis and records undo for the full triple. */
	public EditPosition(name: string, declared: string, text: string): string {
		const entity = this._entity();
		if (!entity?.Position) return "That field is not on this entity.";
		const axis = Number(declared.slice("Transform.Position/".length));
		if (axis !== 0 && axis !== 1 && axis !== 2) return "That field is not on this entity.";
		if (text === "" || !/^-?\d+(\.\d+)?$/.test(text)) return `${name} needs a number.`;
		const value = Number(text);
		if (!Number.isFinite(value)) return `${name} needs a number.`;
		const before: [number, number, number] = [entity.Position[0], entity.Position[1], entity.Position[2]];
		const blender = LegacyToBlenderVector(before);
		if (blender[axis] === value) return `${name} set to ${text}`;
		blender[axis] = value;
		const after = BlenderToLegacyVector(blender);
		entity.Position = after;
		this._history.Record({ Kind: "position", Name: entity.Name, Before: before, After: after });
		return `${name} set to ${text}`;
	}

	/** Writes one Euler axis in degrees and stores the matching quaternion. */
	public EditRotation(name: string, declared: string, text: string): string {
		const entity = this._entity();
		if (!entity) return "That field is not on this entity.";
		if (!entity.Rotation) entity.Rotation = [0, 0, 0, 1];
		const axis = Number(declared.slice("Transform.Rotation/".length));
		if (axis !== 0 && axis !== 1 && axis !== 2) return "That field is not on this entity.";
		if (text === "" || !/^-?\d+(\.\d+)?$/.test(text)) return `${name} needs a number.`;
		const value = Number(text);
		if (!Number.isFinite(value)) return `${name} needs a number.`;
		const before = [...entity.Rotation] as [number, number, number, number];
		const degrees = [...DegreesFromQuaternion(LegacyToBlenderRotation(before))] as [number, number, number];
		if (Math.abs(degrees[axis] - value) < 0.0005) return `${name} set to ${text}`;
		degrees[axis] = value;
		const after = BlenderToLegacyRotation(QuaternionFromDegrees(degrees));
		entity.Rotation = after;
		this._history.Record({ Kind: "rotation", Name: entity.Name, Before: before, After: after });
		return `${name} set to ${text}`;
	}

	/** One undo returns the position and quaternion that were showing. */
	public ResetTransform(): string {
		const entity = this._entity();
		if (!entity) return "Select an entity first.";
		if (entity.bHasTransform === false) return "That entity has no Transform.";
		if (!entity.Position) entity.Position = [0, 0, 0];
		if (!entity.Rotation) entity.Rotation = [0, 0, 0, 1];
		const beforePosition = [...entity.Position] as [number, number, number];
		const beforeRotation = [...entity.Rotation] as [number, number, number, number];
		const afterPosition: [number, number, number] = [0, 0, 0];
		const afterRotation: FQuatTuple = [...IdentityRotation];
		if (sameTriple(beforePosition, afterPosition) && sameQuat(beforeRotation, afterRotation)) return "Transform is already reset.";
		entity.Position = afterPosition;
		entity.Rotation = [afterRotation[0], afterRotation[1], afterRotation[2], afterRotation[3]];
		const pending = entity.Pending?.filter((option) => option.Key !== "rotation");
		if (pending && pending.length > 0) entity.Pending = pending;
		else delete entity.Pending;
		this._history.Record({
			Kind: "pose",
			Name: entity.Name,
			BeforePosition: beforePosition,
			BeforeRotation: beforeRotation,
			AfterPosition: afterPosition,
			AfterRotation: [...afterRotation],
		});
		return "Transform reset";
	}

	public EditSize(declared: string, text: string): string {
		const entity = this._entity();
		const size = entity?.Size;
		const value = Number(text);
		if (!size || !text.trim() || !Number.isFinite(value) || value <= 0) return "Size must be greater than zero.";
		const next = BlenderToLegacyExtents(size);
		next[Number(declared.at(-1))] = value;
		return this.EditPreview({ Name: entity.Name, Size: BlenderToLegacyExtents(next) });
	}

	/** Writes one scale axis. Values are shown in the authoring basis and stored in viewport axes. */
	public EditScale(declared: string, text: string): string {
		const entity = this._entity();
		const scale = entity?.Scale ?? (entity?.bMapEntity ? [1, 1, 1] as [number, number, number] : undefined);
		const value = Number(text);
		if (!entity || !scale || !text.trim() || !Number.isFinite(value) || value <= 0) return "Scale must be greater than zero.";
		const next = BlenderToLegacyExtents(scale);
		next[Number(declared.at(-1))] = value;
		return this.EditPreview({ Name: entity.Name, Scale: BlenderToLegacyExtents(next) });
	}
}

function sameTriple(left: readonly number[], right: readonly number[]): boolean {
	return left.every((value, index) => value === right[index]);
}

function sameQuat(left: readonly number[], right: readonly number[]): boolean {
	return left.every((value, index) => Math.abs(value - right[index]!) < 1e-6);
}

/** @deprecated Use CSSceneTransformEdits. */
export { CSSceneTransformEdits as SceneTransformEdits };
