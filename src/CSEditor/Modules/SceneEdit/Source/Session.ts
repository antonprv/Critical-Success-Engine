// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CopyValue, FieldsFromCSharp, FieldsFromTypeScript, type Json } from "../../Inspector/Source/Expose";
import { AddComponent, ComponentCatalog, type ComponentKind } from "./Components";
import { DegreesFromQuaternion, FormatDegrees, IdentityRotation, IsUnitQuaternion, QuaternionFromDegrees, type QuatTuple } from "./Orientation";
import { ReadScene, WriteScene, type TextComponent, type TextEntity, type TextScene } from "./SceneText";
import type { ViewportMark } from "./EditorViewport";
import type { PreviewEdit } from "./PreviewGizmo";
import { Quat } from "../../../../CSEngine/Core/Source/Engine/Math/Quat";
import { Vec3 } from "../../../../CSEngine/Core/Source/Engine/Math/Vec3";
import { RendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import { EditorModelUrl } from "./EditorModel";
import {
	BlenderToLegacyExtents, BlenderToLegacyRotation, BlenderToLegacyVector, BlenderToLegacyPoints,
	LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../../../../CSEngine/Core/Source/Engine/Math/WorldBasis";

function verticesColor(value: unknown): [number, number, number] | undefined {
	return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))
		? [value[0], value[1], value[2]] : undefined;
}

interface HierarchyPose { Position?: NonNullable<TextEntity["Position"]>; Rotation?: NonNullable<TextEntity["Rotation"]>; Parent?: string; }
const EmptyPosition: [number, number, number] = [0, 0, 0];

/** The fixture project the shell edits until a real .cseproject is opened. */
export const SampleSceneText = [
	`Ent("Lamp", [Comp("MeshRenderer", {"Power":1,"Color":{"r":1,"g":0},"Tags":["lamp"]}), CSharp("Game.Lamp", {"Power":2})], { position: [0, 1, 0] })`,
	`Ent("Camera", [Comp("FixedCamera", {"Fov":60})], { position: [0, 2, 4] })`,
].join("\n");

export const SampleTypeScript = `
class MeshRenderer extends Component {
  @Expose
  public Power = 1
  @Expose
  public Color = { r: 1, g: 0 }
  @Expose
  public Tags = ["lamp"]
  private note = "mesh"
}
class FixedCamera extends Component {
  @Expose
  public Fov = 60
}
`;

export const SampleCSharp = `
class Lamp : Component {
  [Expose]
  public int Power = 2;
  private string note = "script";
}
`;

export const SampleContent = ["Content/Meshes/Lamp.mesh", "Content/UI/Menu.ui.json"];
export const SampleSource = ["Source/Lamp.ts", "Source/Lamp.cs"];

export interface InspectorRow {
	Name: string;
	Declared: string;
	Editable: boolean;
	Text: string;
	/** Component header rows can be removed from the entity. */
	Removable?: boolean;
	/** An editable list can grow by one copied item. */
	Append?: boolean;
	/** One item of an editable list can be removed. */
	Drop?: boolean;
	/** A boolean value is a checkbox. Reset is the transform action. */
	Kind?: "bool" | "reset" | "component";
}

/** The open fixture: graph selection, inspector rows, and writing a public field. */
export class EditorSession {
	public readonly Scene: TextScene;
	public Catalog: ComponentKind[];
	public Selected = "";
	private readonly _typescript: string;
	private readonly _csharp: string;
	private readonly _types = new Map<string, { Language: "ts" | "csharp"; Text: string; }>();
	private readonly _undo: HistoryStep[] = [];
	private readonly _redo: HistoryStep[] = [];
	private _clip: TextEntity | null = null;
	private _locationId = "";
	private _instanceId = "";

	public constructor(text: string | TextScene = SampleSceneText, typescript = SampleTypeScript, csharp = SampleCSharp) {
		this.Scene = typeof text === "string" ? ReadScene(text).Scene ?? { Entities: [] } : text;
		this.Catalog = ComponentCatalog(typescript, csharp);
		this._typescript = typescript;
		this._csharp = csharp;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
	}

	/** Class texts used instead of the fixture sources when the project has that class. */
	public SetTypes(entries: readonly { Name: string; Language: "ts" | "csharp"; Text: string; }[]): void {
		this._types.clear();
		const typescript: string[] = [];
		const csharp: string[] = [];
		for (const entry of entries) {
			this._types.set(entry.Name, entry);
			(entry.Language === "csharp" ? csharp : typescript).push(entry.Text);
		}
		if (entries.length > 0) this.Catalog = ComponentCatalog(typescript.join("\n"), csharp.join("\n"));
	}

	/** Moves an entity in the ground plane. Y stays as it was. */
	public Move(name: string, x: number, z: number): string {
		const entity = this.Scene.Entities.find((entry) => entry.Name === name);
		if (!entity?.Position) return "That entity has no position.";
		if (!Number.isFinite(x) || !Number.isFinite(z)) return "That position is not a number.";
		if (entity.Parent) {
			this.Selected = name;
			return this.EditWorldPreview({ Name: name, Position: [x, this.WorldPose(entity).Position.Y, z] });
		}
		if (entity.Position[0] !== x || entity.Position[2] !== z) {
			this._undo.push({ Kind: "move", Name: name, X: entity.Position[0], Z: entity.Position[2], NextX: x, NextZ: z });
			this._redo.length = 0;
			entity.Position = [x, entity.Position[1], z];
		}
		this.Selected = name;
		return `${name} moved`;
	}

	/** One gesture contributes one undo entry, regardless of pointer updates. */
	public EditPreview(edit: PreviewEdit): string {
		return this.ApplyTransform(edit);
	}

	public ApplyInspectorTransform(fields: Readonly<Record<string, string>>): string {
		const edit: PreviewEdit = { Name: this.Selected };
		for (const axis of ["Position", "Rotation", "Size"] as const) {
			const rows = this.Rows().filter((row) => row.Editable && row.Declared.startsWith(`Transform.${axis}/`));
			if (rows.length !== 3 || !rows.some((row) => Object.hasOwn(fields, row.Declared))) continue;
			const values: [number, number, number] = [0, 0, 0];
			for (const [index, row] of rows.entries()) {
				const text = (fields[row.Declared] ?? row.Text).trim();
				const value = Number(text);
				if (!text || !Number.isFinite(value)) return `${row.Name} needs a number.`;
				if (axis === "Size" && value <= 0) return "Size must be greater than zero.";
				values[index] = value;
			}
			if (axis === "Rotation") edit.Rotation = BlenderToLegacyRotation(QuaternionFromDegrees(values));
			else if (axis === "Position") edit.Position = BlenderToLegacyVector(values);
			else edit.Size = BlenderToLegacyExtents(values);
		}
		return this.ApplyTransform(edit, true);
	}

	private ApplyTransform(edit: PreviewEdit, inspector = false): string {
		const entity = this.Entity();
		if (!entity || entity.Name !== edit.Name || (!inspector && !entity.Position)) return "Select an object in Preview.";
		const before: PreviewEdit = { Name: entity.Name };
		const after: PreviewEdit = { Name: entity.Name };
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
		if (!after.Position && !after.Rotation && !after.Size) return "Transform unchanged.";
		const step: HistoryStep = { Kind: "preview", Name: entity.Name, Before: before, After: after };
		this.Apply(step, true);
		this._undo.push(step);
		this._redo.length = 0;
		return `${entity.Name} transformed`;
	}

	public CanUndo(): boolean { return this._undo.length > 0; }
	public CanRedo(): boolean { return this._redo.length > 0; }

	public Undo(): string {
		const step = this._undo.pop();
		if (!step || !this.Apply(step, false)) return "Nothing to undo.";
		this._redo.push(step);
		return this.StepText(step, "undone");
	}

	public Redo(): string {
		const step = this._redo.pop();
		if (!step || !this.Apply(step, true)) return "Nothing to redo.";
		this._undo.push(step);
		return this.StepText(step, "redone");
	}

	public Names(): string[] {
		return this.Scene.Entities.map((entity) => entity.Name);
	}

	public Hierarchy(): { Name: string; Parent?: string; }[] {
		return this.Scene.Entities.map(({ Name, Parent }) => Parent ? { Name, Parent } : { Name });
	}

	private WorldPose(entity?: TextEntity): { Position: Vec3; Rotation: Quat; } {
		const position = Vec3.FromTuple(entity?.Position ?? EmptyPosition);
		const rotation = Quat.FromTuple(entity?.Rotation ?? IdentityRotation);
		if (!entity?.Parent) return { Position: position, Rotation: rotation };
		const parent = this.WorldPose(this.Scene.Entities.find((entry) => entry.Name === entity.Parent));
		return { Position: parent.Rotation.Rotate(position).Add(parent.Position), Rotation: parent.Rotation.Mul(rotation).Normalized() };
	}

	public Reparent(name: string, parentName: string): string {
		const entity = this.Scene.Entities.find((row) => row.Name === name);
		const parent = this.Scene.Entities.find((row) => row.Name === parentName);
		if (!entity || (parentName && !parent)) return "Choose a parent in this scene.";
		if ((entity.Parent ?? "") === parentName) return "Parent unchanged.";
		if ([entity, parent].some((row) => row?.Pending?.some((field) => field.Key === "position" || field.Key === "rotation"))) {
			return "Edit the computed transform in Code before changing its parent.";
		}
		for (let ancestor = parent; ancestor; ancestor = this.Scene.Entities.find((row) => row.Name === ancestor?.Parent)) {
			if (ancestor === entity) return "An entity cannot be parented to itself or its descendants.";
		}
		const world = this.WorldPose(entity);
		const basis = this.WorldPose(parent);
		const inverse = basis.Rotation.Inverse();
		const before: HierarchyPose = {
			...(entity.Parent ? { Parent: entity.Parent } : {}),
			...(entity.Position ? { Position: [...entity.Position] } : {}),
			...(entity.Rotation ? { Rotation: [...entity.Rotation] } : {}),
		};
		const after: HierarchyPose = {
			...(parent ? { Parent: parent.Name } : {}),
			Position: inverse.Rotate(world.Position.Sub(basis.Position)).ToTuple(),
			Rotation: inverse.Mul(world.Rotation).Normalized().ToTuple(),
		};
		const step: HistoryStep = { Kind: "parent", Name: name, Before: before, After: after };
		this.Apply(step, true);
		this._undo.push(step);
		this._redo.length = 0;
		return parent ? `${name} parented to ${parent.Name}` : `${name} moved to scene root`;
	}

	public EditWorldPreview(edit: PreviewEdit): string {
		const entity = this.Scene.Entities.find((row) => row.Name === edit.Name);
		if (!entity?.Parent) return this.EditPreview(edit);
		const basis = this.WorldPose(this.Scene.Entities.find((row) => row.Name === entity.Parent));
		const inverse = basis.Rotation.Inverse();
		return this.EditPreview({
			...edit,
			...(edit.Position ? { Position: inverse.Rotate(Vec3.FromTuple(edit.Position).Sub(basis.Position)).ToTuple() } : {}),
			...(edit.Rotation ? { Rotation: inverse.Mul(Quat.FromTuple(edit.Rotation)).Normalized().ToTuple() } : {}),
		});
	}

	/** Top-view marks. X is east, Y is up, Z is north. Entities without a position are omitted. */
	public Marks(): ViewportMark[] {
		const marks: ViewportMark[] = [];
		for (const entity of this.Scene.Entities) {
			if (!entity.Position) continue;
			const world = this.WorldPose(entity);
			const renderer = entity.Components.find((component) => component.Type === "MeshRenderer");
			const model = renderer?.Props.Mesh;
			const mesh = model && typeof model === "object" && !Array.isArray(model) ? model : undefined;
			const raw = mesh?.shape === RendMesh.Triangles && Array.isArray(mesh.vertices) ? mesh.vertices : undefined;
			const valid = raw && raw.length >= 9 && raw.length % 9 === 0 && raw.every((n) => typeof n === "number" && Number.isFinite(n));
			const triangleColor = verticesColor(renderer?.Props.Color);
			const vertices = valid && renderer?.PreviewBasis ? (renderer.PreviewBasis === 2 ? BlenderToLegacyPoints(raw as number[]) : [...raw as number[]]) : undefined;
			const bounds = vertices ? (() => {
				const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
				vertices.forEach((value, index) => { const axis = index % 3; min[axis] = Math.min(min[axis]!, value); max[axis] = Math.max(max[axis]!, value); });
				return { Center: min.map((value, axis) => (value + max[axis]!) / 2) as [number, number, number], Size: min.map((value, axis) => Math.max(0.01, max[axis]! - value)) as [number, number, number] };
			})() : undefined;
			marks.push({
				Name: entity.Name,
				...(entity.Parent ? { Parent: entity.Parent } : {}),
				X: world.Position.X,
				Y: world.Position.Y,
				Z: world.Position.Z,
				...(entity.Size ? { Size: entity.Size } : {}),
				...(vertices ? { Triangles: vertices } : {}),
				...(bounds ? { ModelBounds: bounds } : {}),
				...(entity.Color ? { Color: entity.Color } : vertices && triangleColor ? { Color: triangleColor } : {}),
				...(mesh && mesh.shape === RendMesh.Gltf && typeof mesh.rootUrl === "string" && typeof mesh.sceneFilename === "string"
					? { Model: { RootUrl: mesh.rootUrl, Filename: mesh.sceneFilename } } : {}),
				...(entity.Rotation || entity.Parent ? { Rotation: world.Rotation.ToTuple() } : {}),
				...(entity.Pending?.some((field) => field.Key === "rotation") ? { CanRotate: false } : {}),
			});
		}
		return marks;
	}

	public KeptText(): string[] {
		return this.Scene.Entities.flatMap((entity) => (entity.Pending ?? []).map((option) => `${entity.Name}.${option.Key} was kept as text and was not evaluated.`));
	}

	public Select(name: string): boolean {
		if (name && !this.Scene.Entities.some((entity) => entity.Name === name)) return false;
		this.Selected = name;
		return true;
	}

	/** The selected entity's explicit id. A placed copy also carries its location and instance. */
	public Address(): { LocationId?: string; InstanceId?: string; LocalId: string; } | null {
		const id = this.Entity()?.LocalId;
		if (!id) return null;
		if (!this._locationId) return { LocalId: id };
		return { LocationId: this._locationId, InstanceId: this._instanceId, LocalId: id };
	}

	/** Which placed copy is open. This is not written into the scene text. */
	public Placement(): { LocationId: string; InstanceId: string; } | null {
		if (!this._locationId) return null;
		return { LocationId: this._locationId, InstanceId: this._instanceId };
	}

	/** Opens this session as one placed copy. Blank or padded ids are refused. */
	public BindPlacement(locationId: string, instanceId: string): boolean {
		if (!locationId || locationId.trim() !== locationId) return false;
		if (!instanceId || instanceId.trim() !== instanceId) return false;
		this._locationId = locationId;
		this._instanceId = instanceId;
		return true;
	}

	/** Leaves the placed copy and edits the shared scene text. */
	public ClearPlacement(): void {
		this._locationId = "";
		this._instanceId = "";
	}

	/** Selects by the saved local id, not by the visible name or list index. */
	public SelectLocal(localId: string): boolean {
		const entity = this.Scene.Entities.find((entry) => entry.LocalId === localId);
		if (!entity) return false;
		this.Selected = entity.Name;
		return true;
	}

	/**
	 * Assigns an explicit id when this entity is placed in a world.
	 * An entity that already has one keeps it. This does not run on ordinary load.
	 */
	public PlaceInWorld(localId: string): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		if (entity.LocalId) return entity.LocalId;
		if (!localId || localId.trim() !== localId) return "That address needs an explicit id.";
		if (this.Scene.Entities.some((entry) => entry.LocalId === localId)) return "That address is already used.";
		entity.LocalId = localId;
		return localId;
	}

	public Rows(): InspectorRow[] {
		const entity = this.Entity();
		if (!entity) return [];
		const rows: InspectorRow[] = [
			{ Name: "Name", Declared: "Entity.Name", Editable: true, Text: entity.Name },
		];
		const position = LegacyToBlenderVector(entity.Position ?? EmptyPosition);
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
		rows.push({ Name: "Reset transform", Declared: "Transform.Reset", Editable: false, Text: "Reset", Kind: "reset" });
		if (entity.Helper === "StaticBox") {
			rows.push(
				{ Name: "MeshRenderer", Declared: "StaticBox.MeshRenderer", Editable: false, Text: "", Kind: "component" },
				{ Name: "Mesh", Declared: "StaticBox.Mesh", Editable: false, Text: "Box" },
				{ Name: "Color", Declared: "StaticBox.Color", Editable: false, Text: entity.Color?.join(", ") ?? "Set in Code" },
				{ Name: "StaticBody", Declared: "StaticBox.StaticBody", Editable: false, Text: "", Kind: "component" },
				{ Name: "Shape", Declared: "StaticBox.Shape", Editable: false, Text: "Box" },
			);
		}
		for (const component of entity.Components) {
			rows.push({ Name: component.Type, Declared: component.Type, Editable: false, Text: component.Kind, Removable: true });
			const className = component.Type.split(".").pop() ?? component.Type;
			const known = this._types.get(className);
			const text = known?.Text ?? ClassBody(component.Kind === "csharp" ? this._csharp : this._typescript, className);
			const language = known?.Language ?? component.Kind;
			const fields = language === "csharp" ? FieldsFromCSharp(text) : FieldsFromTypeScript(text);
			for (const field of fields.Fields) {
				const head = `${component.Type}.${field.Declared}`;
				const value = component.Props[field.Declared];
				if (value !== null && typeof value === "object") {
					const copied = CopyValue(value);
					if (copied.Problem) {
						rows.push({ Name: field.Name, Declared: head, Editable: false, Text: copied.Problem.Message });
						continue;
					}
					Flatten(rows, field.Name, head, value, field.Editable);
					continue;
				}
				rows.push(FieldRow(field.Name, head, field.Editable, value));
			}
		}
		return rows;
	}

	/** Writes one public field or a Position axis. A private field or a bad number is refused. */
	public Edit(declared: string, text: string): string {
		const row = this.Rows().find((entry) => entry.Declared === declared);
		if (!row) return "That field is not on this entity.";
		if (!row.Editable) return `${row.Name} is visible and cannot be edited.`;
		if (declared === "Entity.Name") return this.Rename(text);
		if (declared.startsWith("Transform.Position/")) {
			return this.EditPosition(row.Name, declared, text);
		}
		if (declared.startsWith("Transform.Size/")) {
			const size = this.Entity()?.Size;
			const value = Number(text);
			if (!size || !text.trim() || !Number.isFinite(value) || value <= 0) return "Size must be greater than zero.";
			const next = BlenderToLegacyExtents(size);
			next[Number(declared.at(-1))] = value;
			return this.EditPreview({ Name: this.Selected, Size: BlenderToLegacyExtents(next) });
		}
		if (declared.startsWith("Transform.Rotation/")) {
			return this.EditRotation(row.Name, declared, text);
		}
		const value = ParseText(text);
		if (value === undefined) return `${row.Name} needs a number or text.`;
		const slash = declared.indexOf("/");
		const head = slash < 0 ? declared : declared.slice(0, slash);
		const rest = slash < 0 ? [] : declared.slice(slash + 1).split("/");
		const dot = head.lastIndexOf(".");
		const type = head.slice(0, dot);
		const field = head.slice(dot + 1);
		const component = this.Entity()?.Components.find((entry) => entry.Type === type);
		if (!component) return "That field is not on this entity.";
		if (rest.length > 0) {
			const root = component.Props[field];
			if (root === null || typeof root !== "object") return "That field is not on this entity.";
		}
		const before = JSON.parse(JSON.stringify(component.Props)) as Record<string, Json>;
		if (rest.length === 0) component.Props[field] = value;
		else WriteAt(component.Props[field] as object, rest, value);
		const after = JSON.parse(JSON.stringify(component.Props)) as Record<string, Json>;
		if (JSON.stringify(before) !== JSON.stringify(after)) {
			this._undo.push({ Kind: "field", Name: this.Selected, Type: type, Declared: declared, Before: before, After: after });
			this._redo.length = 0;
		}
		return `${row.Name} set to ${text}`;
	}

	/** Copies the last item of an editable list, or adds an empty text item. */
	public Append(declared: string): string {
		const found = this.ListAt(declared, false);
		if (typeof found === "string") return found;
		const before = JSON.parse(JSON.stringify(found.Component.Props)) as Record<string, Json>;
		let next: Json = "";
		if (found.List.length > 0) {
			try { next = JSON.parse(JSON.stringify(found.List[found.List.length - 1])) as Json; }
			catch { return `${found.Name} cannot be extended.`; }
		}
		found.List.push(next);
		this.Remember(found.Component, found.Type, declared, before);
		return `${found.Name} extended`;
	}

	/** Removes one item from an editable list. */
	public DropItem(declared: string): string {
		const found = this.ListAt(declared, true);
		if (typeof found === "string") return found;
		const before = JSON.parse(JSON.stringify(found.Component.Props)) as Record<string, Json>;
		found.List.splice(found.Index, 1);
		this.Remember(found.Component, found.Type, declared, before);
		return `${found.Name} removed`;
	}

	/** Finds an editable list. Item paths end with a numeric index. */
	private ListAt(declared: string, item: boolean): string | {
		Name: string;
		Type: string;
		Component: TextComponent;
		List: Json[];
		Index: number;
	} {
		if (!this.Entity()) return "Select an entity first.";
		const slash = declared.lastIndexOf("/");
		const indexText = item ? declared.slice(slash + 1) : "";
		const head = item ? declared.slice(0, slash) : declared;
		if (item && (slash < 0 || !/^\d+$/.test(indexText))) return "That list is not on this entity.";
		const row = this.Rows().find((entry) => entry.Declared === (item ? declared : head));
		if (!row) return "That list is not on this entity.";
		if (item && !row.Drop) return `${row.Name} is visible and cannot be edited.`;
		if (!item && !row.Append) return `${row.Name} is visible and cannot be extended.`;
		const dot = head.lastIndexOf(".");
		if (dot < 0) return "That list is not on this entity.";
		const type = head.slice(0, dot);
		const fieldPath = head.slice(dot + 1).split("/");
		const component = this.Entity()?.Components.find((entry) => entry.Type === type);
		if (!component) return "That list is not on this entity.";
		let cursor: unknown = component.Props[fieldPath[0]!];
		for (let step = 1; step < fieldPath.length; step++) {
			if (cursor === null || typeof cursor !== "object") return "That list is not on this entity.";
			const key = fieldPath[step]!;
			cursor = Array.isArray(cursor) ? cursor[Number(key)] : (cursor as Record<string, unknown>)[key];
		}
		if (!Array.isArray(cursor)) return "That list is not on this entity.";
		const index = item ? Number(indexText) : -1;
		if (item && (index < 0 || index >= cursor.length)) return "That list is not on this entity.";
		return { Name: row.Name, Type: type, Component: component, List: cursor as Json[], Index: index };
	}

	/** Records one component snapshot when the list actually changed. */
	private Remember(component: TextComponent, type: string, declared: string, before: Record<string, Json>): void {
		const after = JSON.parse(JSON.stringify(component.Props)) as Record<string, Json>;
		if (JSON.stringify(before) === JSON.stringify(after)) return;
		this._undo.push({ Kind: "field", Name: this.Selected, Type: type, Declared: declared, Before: before, After: after });
		this._redo.length = 0;
	}

	/** Adds an empty entity named Entity, or Entity N when that name is taken. */
	public Create(): string {
		const name = NextFreeName(this.Scene.Entities.map((entry) => entry.Name), "Entity");
		const index = this.Scene.Entities.length;
		const place: [number, number, number] = [index, 0, 0];
		const entity: TextEntity = { Name: name, Position: place, Components: [] };
		this.Scene.Entities.push(entity);
		this._undo.push({
			Kind: "spawn",
			Entity: { Name: name, Position: [place[0], place[1], place[2]], Components: [] },
			Index: index,
			Previous: this.Selected,
		});
		this._redo.length = 0;
		this.Selected = name;
		return `${name} added`;
	}

	/** Adds a project model at the origin and records one undo step. */
	public PlaceModel(path: string): string {
		const slash = path.lastIndexOf("/");
		const root = path.slice(0, slash + 1), filename = path.slice(slash + 1);
		const stem = filename.replace(/\.(gltf|glb)$/i, "");
		if (!stem.trim() || !EditorModelUrl(root, filename)) return "Choose a model in Content.";
		const name = NextFreeName(this.Scene.Entities.map((entry) => entry.Name), stem);
		const entity: TextEntity = { Name: name, Position: [0, 0, 0], Components: [{ Kind: "comp", Type: "MeshRenderer", Props: { Mesh: { shape: RendMesh.Gltf, rootUrl: root, sceneFilename: filename } } }] };
		const index = this.Scene.Entities.length;
		this.Scene.Entities.push(entity);
		this._undo.push({ Kind: "spawn", Entity: JSON.parse(JSON.stringify(entity)) as TextEntity, Index: index, Previous: this.Selected });
		this._redo.length = 0;
		this.Selected = name;
		return `${name} added`;
	}

	/** Deletes the selected entity. Undo restores it at the same index. */
	public Delete(): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		if (this.Scene.Entities.some((row) => row.Parent === entity.Name)) return "Move the children before deleting their parent.";
		const index = this.Scene.Entities.findIndex((entry) => entry.Name === entity.Name);
		if (index < 0) return "Select an entity first.";
		const copy = JSON.parse(JSON.stringify(entity)) as TextEntity;
		this.Scene.Entities.splice(index, 1);
		this._undo.push({ Kind: "delete", Entity: copy, Index: index });
		this._redo.length = 0;
		this.Selected = this.Scene.Entities[Math.min(index, this.Scene.Entities.length - 1)]?.Name ?? "";
		return `${copy.Name} deleted`;
	}

	/** Moves the selected entity one place up or down in the graph. */
	public Reorder(delta: -1 | 1): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const index = this.Scene.Entities.findIndex((entry) => entry.Name === entity.Name);
		const next = index + delta;
		if (index < 0 || next < 0 || next >= this.Scene.Entities.length) return `${entity.Name} stayed`;
		const [moved] = this.Scene.Entities.splice(index, 1);
		if (!moved) return `${entity.Name} stayed`;
		this.Scene.Entities.splice(next, 0, moved);
		this._undo.push({ Kind: "order", Name: entity.Name, From: index, To: next });
		this._redo.length = 0;
		return `${entity.Name} moved in the list`;
	}

	/** Remembers the selected entity for Paste. */
	public Copy(): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		this._clip = JSON.parse(JSON.stringify(entity)) as TextEntity;
		if (entity.Parent) {
			const pose = this.WorldPose(entity);
			delete this._clip.Parent;
			this._clip.Position = pose.Position.ToTuple();
			this._clip.Rotation = pose.Rotation.ToTuple();
		}
		return `${entity.Name} copied`;
	}

	/** Copies the selected entity and removes it. Undo puts the entity back; the clipboard stays. */
	public Cut(): string {
		const copied = this.Copy();
		if (!this._clip) return copied;
		const name = this._clip.Name;
		const removed = this.Delete();
		if (!removed.endsWith(" deleted")) return removed;
		return `${name} cut`;
	}

	public CanPaste(): boolean {
		return this._clip !== null;
	}

	/** Inserts the copied entity after the selection, one unit further on X. */
	public Paste(): string {
		if (!this._clip) return "Copy an entity first.";
		const copy = JSON.parse(JSON.stringify(this._clip)) as TextEntity;
		copy.Name = NextFreeName(this.Scene.Entities.map((entry) => entry.Name), copy.Name);
		if (copy.Position) copy.Position = [copy.Position[0] + 1, copy.Position[1], copy.Position[2]];
		const selected = this.Scene.Entities.findIndex((entry) => entry.Name === this.Selected);
		const index = selected < 0 ? this.Scene.Entities.length : selected + 1;
		const previous = this.Selected;
		this.Scene.Entities.splice(index, 0, copy);
		this._undo.push({
			Kind: "spawn",
			Entity: JSON.parse(JSON.stringify(copy)) as TextEntity,
			Index: index,
			Previous: previous,
		});
		this._redo.length = 0;
		this.Selected = copy.Name;
		return `${copy.Name} pasted`;
	}

	/** Copies the selected entity under the next free "Name N". */
	public Duplicate(): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const copy = JSON.parse(JSON.stringify(entity)) as TextEntity;
		copy.Name = NextCopyName(this.Scene.Entities.map((entry) => entry.Name), entity.Name);
		delete copy.LocalId;
		if (copy.Position) copy.Position = [copy.Position[0] + 1, copy.Position[1], copy.Position[2]];
		const index = this.Scene.Entities.findIndex((entry) => entry.Name === entity.Name) + 1;
		this.Scene.Entities.splice(index, 0, copy);
		this._undo.push({
			Kind: "spawn",
			Entity: JSON.parse(JSON.stringify(copy)) as TextEntity,
			Index: index,
			Previous: entity.Name,
		});
		this._redo.length = 0;
		this.Selected = copy.Name;
		return `${copy.Name} duplicated`;
	}

	/** Renames the selected entity. An empty or duplicate name is refused. */
	public Rename(next: string): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const name = next.trim();
		if (!name) return "Name needs text.";
		if (name === entity.Name) return `Name set to ${name}`;
		if (this.Scene.Entities.some((entry) => entry.Name === name)) return "That name is already used.";
		const before = entity.Name;
		entity.Name = name;
		for (const row of this.Scene.Entities) if (row.Parent === before) row.Parent = name;
		this.Selected = name;
		this._undo.push({ Kind: "rename", Before: before, After: name });
		this._redo.length = 0;
		return `Name set to ${name}`;
	}

	/** Writes one Position axis and records undo for the full triple. */
	private EditPosition(name: string, declared: string, text: string): string {
		const entity = this.Entity();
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
		this._undo.push({ Kind: "position", Name: this.Selected, Before: before, After: after });
		this._redo.length = 0;
		return `${name} set to ${text}`;
	}

	/** Writes one Euler axis in degrees and stores the matching quaternion. */
	private EditRotation(name: string, declared: string, text: string): string {
		const entity = this.Entity();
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
		this._undo.push({ Kind: "rotation", Name: this.Selected, Before: before, After: after });
		this._redo.length = 0;
		return `${name} set to ${text}`;
	}

	/** One undo returns the position and quaternion that were showing. */
	public ResetTransform(): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		if (!entity.Position) entity.Position = [0, 0, 0];
		if (!entity.Rotation) entity.Rotation = [0, 0, 0, 1];
		const beforePosition = [...entity.Position] as [number, number, number];
		const beforeRotation = [...entity.Rotation] as [number, number, number, number];
		const afterPosition: [number, number, number] = [0, 0, 0];
		const afterRotation: QuatTuple = [...IdentityRotation];
		if (sameTriple(beforePosition, afterPosition) && sameQuat(beforeRotation, afterRotation)) return "Transform is already reset.";
		entity.Position = afterPosition;
		entity.Rotation = [afterRotation[0], afterRotation[1], afterRotation[2], afterRotation[3]];
		const pending = entity.Pending?.filter((option) => option.Key !== "rotation");
		if (pending && pending.length > 0) entity.Pending = pending;
		else delete entity.Pending;
		this._undo.push({
			Kind: "pose",
			Name: entity.Name,
			BeforePosition: beforePosition,
			BeforeRotation: beforeRotation,
			AfterPosition: afterPosition,
			AfterRotation: [...afterRotation],
		});
		this._redo.length = 0;
		return "Transform reset";
	}

	public Add(name: string): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const added = AddComponent(entity, this.Catalog, name);
		if (!added.Entity || added.Error) return added.Error ?? "That component was not added.";
		const component = added.Entity.Components[added.Entity.Components.length - 1];
		if (!component) return "That component was not added.";
		const index = this.Scene.Entities.findIndex((entry) => entry.Name === entity.Name);
		this.Scene.Entities[index] = added.Entity;
		this._undo.push({ Kind: "add", Name: entity.Name, Component: component });
		this._redo.length = 0;
		return `${name} added`;
	}

	/** Removes one component from the selected entity. Undo puts it back at the same index. */
	public Remove(type: string): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const index = entity.Components.findIndex((entry) => entry.Type === type);
		if (index < 0) return "That component is not on this entity.";
		const component = entity.Components[index]!;
		entity.Components.splice(index, 1);
		this._undo.push({
			Kind: "remove",
			Name: entity.Name,
			Component: JSON.parse(JSON.stringify(component)) as TextComponent,
			Index: index,
		});
		this._redo.length = 0;
		return `${type} removed`;
	}

	public Write(): string {
		return WriteScene(this.Scene);
	}

	/** Opens shared scene text. A placed copy is left, and its undo is not kept here. */
	public OpenText(text: string): boolean {
		const read = ReadScene(text);
		if (!read.Scene) return false;
		this.Scene.Entities.splice(0, this.Scene.Entities.length, ...read.Scene.Entities);
		this._undo.splice(0, this._undo.length);
		this._redo.splice(0, this._redo.length);
		this.ClearPlacement();
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		return true;
	}

	/** A snapshot that unload can store and load can put back, including undo. */
	public CaptureState(): string {
		return JSON.stringify({
			Text: this.Write(),
			SelectedLocalId: this.Address()?.LocalId ?? null,
			SelectedName: this.Selected,
			Undo: this._undo,
			Redo: this._redo,
		});
	}

	/** Replaces the open scene, selection and undo. Unknown text is refused. */
	public RestoreState(serialized: string): boolean {
		let parsed: { Text?: unknown; SelectedLocalId?: unknown; SelectedName?: unknown; Undo?: unknown; Redo?: unknown; };
		try { parsed = JSON.parse(serialized) as typeof parsed; }
		catch { return false; }
		if (typeof parsed.Text !== "string" || !Array.isArray(parsed.Undo) || !Array.isArray(parsed.Redo)) return false;
		const read = ReadScene(parsed.Text);
		if (!read.Scene) return false;
		this.Scene.Entities.splice(0, this.Scene.Entities.length, ...read.Scene.Entities);
		this._undo.splice(0, this._undo.length, ...(parsed.Undo as HistoryStep[]));
		this._redo.splice(0, this._redo.length, ...(parsed.Redo as HistoryStep[]));
		const localId = typeof parsed.SelectedLocalId === "string" ? parsed.SelectedLocalId : "";
		if (localId && this.SelectLocal(localId)) return true;
		if (typeof parsed.SelectedName === "string" && this.Select(parsed.SelectedName)) return true;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		return true;
	}

	private Entity(): TextEntity | undefined {
		return this.Scene.Entities.find((entity) => entity.Name === this.Selected);
	}

	/** Puts a move, position, rename, delete, field, or add snapshot back. A missing entity or component is refused. */
	private Apply(step: HistoryStep, forward: boolean): boolean {
		if (step.Kind === "rename") {
			const current = forward ? step.Before : step.After;
			const next = forward ? step.After : step.Before;
			const renamed = this.Scene.Entities.find((entry) => entry.Name === current);
			if (!renamed) return false;
			renamed.Name = next;
			for (const row of this.Scene.Entities) if (row.Parent === current) row.Parent = next;
			this.Selected = next;
			return true;
		}
		if (step.Kind === "order") {
			const from = forward ? step.From : step.To;
			const to = forward ? step.To : step.From;
			if (this.Scene.Entities[from]?.Name !== step.Name) return false;
			const [moved] = this.Scene.Entities.splice(from, 1);
			if (!moved) return false;
			this.Scene.Entities.splice(to, 0, moved);
			this.Selected = step.Name;
			return true;
		}
		if (step.Kind === "delete" || step.Kind === "spawn") {
			const copy = JSON.parse(JSON.stringify(step.Entity)) as TextEntity;
			const removing = step.Kind === "delete" ? forward : !forward;
			if (removing) {
				const index = this.Scene.Entities.findIndex((entry) => entry.Name === step.Entity.Name);
				if (index < 0) return false;
				this.Scene.Entities.splice(index, 1);
				if (step.Kind === "spawn" && this.Scene.Entities.some((entry) => entry.Name === step.Previous)) {
					this.Selected = step.Previous;
				} else if (step.Kind === "spawn") {
					this.Selected = this.Scene.Entities[Math.max(0, index - 1)]?.Name ?? "";
				} else {
					this.Selected = this.Scene.Entities[Math.min(index, this.Scene.Entities.length - 1)]?.Name ?? "";
				}
			} else {
				this.Scene.Entities.splice(Math.min(step.Index, this.Scene.Entities.length), 0, copy);
				this.Selected = copy.Name;
			}
			return true;
		}
		const entity = this.Scene.Entities.find((entry) => entry.Name === step.Name);
		if (!entity) return false;
		if (step.Kind === "parent") {
			const pose = forward ? step.After : step.Before;
			delete entity.Parent;
			delete entity.Position;
			delete entity.Rotation;
			if (pose.Parent) entity.Parent = pose.Parent;
			if (pose.Position) entity.Position = [...pose.Position];
			if (pose.Rotation) entity.Rotation = [...pose.Rotation];
		} else if (step.Kind === "move") {
			if (!entity.Position) return false;
			entity.Position = [forward ? step.NextX : step.X, entity.Position[1], forward ? step.NextZ : step.Z];
		} else if (step.Kind === "position") {
			if (!entity.Position) return false;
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
			if (step.After.Rotation) {
				if (edit.Rotation) entity.Rotation = [...edit.Rotation];
				else delete entity.Rotation;
			}
		} else if (step.Kind === "add") {
			if (forward) entity.Components.push(JSON.parse(JSON.stringify(step.Component)) as TextComponent);
			else if (!RemoveAdded(entity, step.Component)) return false;
		} else if (step.Kind === "remove") {
			const copy = JSON.parse(JSON.stringify(step.Component)) as TextComponent;
			if (forward) {
				if (entity.Components[step.Index]?.Type === step.Component.Type && entity.Components[step.Index]?.Kind === step.Component.Kind) {
					entity.Components.splice(step.Index, 1);
				} else if (!RemoveAdded(entity, step.Component)) return false;
			} else {
				entity.Components.splice(Math.min(step.Index, entity.Components.length), 0, copy);
			}
		} else {
			const component = entity.Components.find((entry) => entry.Type === step.Type);
			if (!component) return false;
			component.Props = JSON.parse(JSON.stringify(forward ? step.After : step.Before)) as Record<string, Json>;
		}
		this.Selected = step.Name;
		return true;
	}

	private StepText(step: HistoryStep, done: "undone" | "redone"): string {
		if (step.Kind === "rename") return `${done === "undone" ? step.Before : step.After} ${done}`;
		if (step.Kind === "delete" || step.Kind === "spawn") return `${step.Entity.Name} ${done}`;
		if (step.Kind === "parent" || step.Kind === "move" || step.Kind === "position" || step.Kind === "rotation" || step.Kind === "pose" || step.Kind === "preview" || step.Kind === "order") return `${step.Name} ${done}`;
		if (step.Kind === "add" || step.Kind === "remove") return `${step.Component.Type} ${done}`;
		const name = this.Rows().find((row) => row.Declared === step.Declared)?.Name ?? step.Declared;
		return `${name} ${done}`;
	}
}

function sameTriple(left: readonly number[], right: readonly number[]): boolean {
	return left.every((value, index) => value === right[index]);
}

function sameQuat(left: readonly number[], right: readonly number[]): boolean {
	return left.every((value, index) => Math.abs(value - (right[index] ?? 0)) < 1e-6);
}

function NextFreeName(names: readonly string[], base: string): string {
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

function RemoveAdded(entity: TextEntity, component: TextComponent): boolean {
	for (let index = entity.Components.length - 1; index >= 0; index--) {
		const current = entity.Components[index];
		if (current?.Type === component.Type && current.Kind === component.Kind) {
			entity.Components.splice(index, 1);
			return true;
		}
	}
	return false;
}

type HistoryStep = { Kind: "preview"; Name: string; Before: PreviewEdit; After: PreviewEdit; } | { Kind: "parent"; Name: string; Before: HierarchyPose; After: HierarchyPose; } | {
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
	Entity: TextEntity;
	Index: number;
} | {
	Kind: "spawn";
	Entity: TextEntity;
	Index: number;
	Previous: string;
} | {
	Kind: "add";
	Name: string;
	Component: TextComponent;
} | {
	Kind: "remove";
	Name: string;
	Component: TextComponent;
	Index: number;
} | {
	Kind: "field";
	Name: string;
	Type: string;
	Declared: string;
	Before: Record<string, Json>;
	After: Record<string, Json>;
};

function Flatten(rows: InspectorRow[], name: string, head: string, value: object, editable: boolean): void {
	if (Array.isArray(value)) {
		rows.push({ Name: name, Declared: head, Editable: false, Text: String(value.length), Append: editable });
		value.forEach((item, index) => {
			const declared = `${head}/${index}`;
			if (item !== null && typeof item === "object") Flatten(rows, `${name}[${index}]`, declared, item, editable);
			else {
				const row = FieldRow(`${name}[${index}]`, declared, editable, item as Json);
				if (editable) row.Drop = true;
				rows.push(row);
			}
		});
		return;
	}
	for (const [key, item] of Object.entries(value)) {
		const declared = `${head}/${key}`;
		if (item !== null && typeof item === "object") Flatten(rows, `${name}.${key}`, declared, item, editable);
		else rows.push(FieldRow(`${name}.${key}`, declared, editable, item as Json));
	}
}

function WriteAt(root: object, path: string[], value: Json): void {
	let cursor: unknown = root;
	for (let index = 0; index < path.length - 1; index++) {
		const key = path[index]!;
		cursor = Array.isArray(cursor) ? cursor[Number(key)] : (cursor as Record<string, unknown>)[key];
	}
	const last = path[path.length - 1]!;
	if (Array.isArray(cursor)) cursor[Number(last)] = value;
	else (cursor as Record<string, Json>)[last] = value;
}

function ClassBody(source: string, name: string): string {
	const start = source.indexOf(`class ${name}`);
	if (start < 0) return "";
	const next = source.indexOf("class ", start + 6);
	return source.slice(start, next < 0 ? source.length : next);
}

function FieldRow(name: string, declared: string, editable: boolean, value: Json | undefined): InspectorRow {
	const row: InspectorRow = { Name: name, Declared: declared, Editable: editable, Text: TextOf(value) };
	if (typeof value === "boolean") row.Kind = "bool";
	return row;
}

function TextOf(value: Json | undefined): string {
	return value === undefined ? "" : String(value);
}

function ParseText(text: string): Json | undefined {
	if (text === "true" || text === "false") return text === "true";
	if (text !== "" && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
	if (text.startsWith("{") || text.startsWith("[")) {
		try { return JSON.parse(text) as Json; }
		catch { return undefined; }
	}
	return text;
}
