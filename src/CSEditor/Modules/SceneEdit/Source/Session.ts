// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ComponentCatalog, type ComponentKind } from "./Components";
import { ReadScene, WriteScene, type TextEntity, type TextScene } from "./SceneText";
import { BuildViewportMarks } from "./ViewportMarks";
import { NextFreeName, SceneClipboard } from "./SceneClipboard";
import { SceneComponentEdits } from "./SceneComponentEdits";
import { AssignLocalId, ScenePlacement } from "./ScenePlacement";
import { SceneTransformEdits } from "./SceneTransformEdits";
import type { ViewportMark } from "./EditorViewport";
import type { PreviewEdit } from "./PreviewGizmo";
import { RendMesh } from "../../../../CSEngine/Core/Source/Workers/Common/CommonEnums";
import { BuildInspectorRows, type InspectorRow, type InspectorSource } from "./InspectorRows";
import { ApplyHistoryStep, SceneHistory, type HistoryStep } from "./SceneHistory";
import { EditorModelUrl } from "./EditorModel";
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

export type { InspectorRow } from "./InspectorRows";

/** The open fixture: graph selection, inspector rows, and writing a public field. */
export class EditorSession {
	public readonly Scene: TextScene;
	public Catalog: ComponentKind[];
	public Selected = "";
	private readonly _typescript: string;
	private readonly _csharp: string;
	private readonly _types = new Map<string, InspectorSource>();
	private readonly _history = new SceneHistory((step, forward) => this.Apply(step, forward));
	private readonly _clipboard: SceneClipboard;
	private readonly _placement = new ScenePlacement();
	private readonly _components: SceneComponentEdits;
	private readonly _transforms: SceneTransformEdits;

	public constructor(text: string | TextScene = SampleSceneText, typescript = SampleTypeScript, csharp = SampleCSharp) {
		this.Scene = typeof text === "string" ? ReadScene(text).Scene ?? { Entities: [] } : text;
		this.Catalog = ComponentCatalog(typescript, csharp);
		this._typescript = typescript;
		this._csharp = csharp;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		this._components = new SceneComponentEdits(
			this.Scene, () => this.Entity(), () => this.Rows(), this._history,
		);
		this._clipboard = new SceneClipboard(
			this.Scene, this._history, () => this.Entity(),
		() => this.Selected, (name) => { this.Selected = name; },
		);
		this._transforms = new SceneTransformEdits(
			this.Scene, this._history, () => this.Entity(), () => this.Rows(),
			(name) => { this.Selected = name; }, (step) => this.Apply(step, true),
		);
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

	public Move(name: string, x: number, z: number): string {
		return this._transforms.Move(name, x, z);
	}

	public EditPreview(edit: PreviewEdit): string {
		return this._transforms.EditPreview(edit);
	}

	public ApplyInspectorTransform(fields: Readonly<Record<string, string>>): string {
		return this._transforms.ApplyInspectorTransform(fields);
	}

	public CanUndo(): boolean { return this._history.CanUndo(); }
	public CanRedo(): boolean { return this._history.CanRedo(); }

	public Undo(): string {
		const step = this._history.Undo();
		if (!step) return "Nothing to undo.";
		return this.StepText(step, "undone");
	}

	public Redo(): string {
		const step = this._history.Redo();
		if (!step) return "Nothing to redo.";
		return this.StepText(step, "redone");
	}

	public Names(): string[] {
		return this.Scene.Entities.map((entity) => entity.Name);
	}

	public Hierarchy(): { Name: string; Parent?: string; }[] {
		return this.Scene.Entities.map(({ Name, Parent }) => Parent ? { Name, Parent } : { Name });
	}

	public Reparent(name: string, parentName: string): string {
		return this._transforms.Reparent(name, parentName);
	}

	public EditWorldPreview(edit: PreviewEdit): string {
		return this._transforms.EditWorldPreview(edit);
	}

	public Marks(): ViewportMark[] {
		return BuildViewportMarks(this.Scene.Entities);
	}

	public KeptText(): string[] {
		return this.Scene.Entities.flatMap((entity) => (entity.Pending ?? []).map((option) => `${entity.Name}.${option.Key} was kept as text and was not evaluated.`));
	}

	public Select(name: string): boolean {
		if (name && !this.Scene.Entities.some((entity) => entity.Name === name)) return false;
		this.Selected = name;
		return true;
	}

	public Address(): { LocationId?: string; InstanceId?: string; LocalId: string; } | null {
		return this._placement.Address(this.Entity()?.LocalId);
	}

	public Placement(): { LocationId: string; InstanceId: string; } | null {
		return this._placement.Placement();
	}

	public BindPlacement(locationId: string, instanceId: string): boolean {
		return this._placement.BindPlacement(locationId, instanceId);
	}

	public ClearPlacement(): void {
		this._placement.ClearPlacement();
	}

	/** Selects by the saved local id, not by the visible name or list index. */
	public SelectLocal(localId: string): boolean {
		const entity = this.Scene.Entities.find((entry) => entry.LocalId === localId);
		if (!entity) return false;
		this.Selected = entity.Name;
		return true;
	}

	public PlaceInWorld(localId: string): string {
		return AssignLocalId(this.Scene.Entities, this.Entity(), localId);
	}

	public Rows(): InspectorRow[] {
		const entity = this.Entity();
		return entity ? BuildInspectorRows(entity, this._types, this._typescript, this._csharp) : [];
	}

	/** Writes one public field or a Position axis. A private field or a bad number is refused. */
	public Edit(declared: string, text: string): string {
		const row = this.Rows().find((entry) => entry.Declared === declared);
		if (!row) return "That field is not on this entity.";
		if (!row.Editable) return `${row.Name} is visible and cannot be edited.`;
		if (declared === "Entity.Name") return this.Rename(text);
		if (declared.startsWith("Transform.Position/")) {
			return this._transforms.EditPosition(row.Name, declared, text);
		}
		if (declared.startsWith("Transform.Size/")) {
			return this._transforms.EditSize(declared, text);
		}
		if (declared.startsWith("Transform.Rotation/")) {
			return this._transforms.EditRotation(row.Name, declared, text);
		}
		return this._components.Edit(declared, text, row.Name);
	}

	public Append(declared: string): string {
		return this._components.Append(declared);
	}

	public DropItem(declared: string): string {
		return this._components.DropItem(declared);
	}

	/** Adds an empty entity named Entity, or Entity N when that name is taken. */
	public Create(): string {
		const name = NextFreeName(this.Scene.Entities.map((entry) => entry.Name), "Entity");
		const index = this.Scene.Entities.length;
		const place: [number, number, number] = [index, 0, 0];
		const entity: TextEntity = { Name: name, Position: place, Components: [] };
		this.Scene.Entities.push(entity);
		this._history.Record({
			Kind: "spawn",
			Entity: { Name: name, Position: [place[0], place[1], place[2]], Components: [] },
			Index: index,
			Previous: this.Selected,
		});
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
		this._history.Record({ Kind: "spawn", Entity: JSON.parse(JSON.stringify(entity)) as TextEntity, Index: index, Previous: this.Selected });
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
		this._history.Record({ Kind: "delete", Entity: copy, Index: index });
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
		this._history.Record({ Kind: "order", Name: entity.Name, From: index, To: next });
		return `${entity.Name} moved in the list`;
	}

	public Copy(): string {
		return this._clipboard.Copy();
	}

	/** Copies the selected entity and removes it. Undo puts the entity back; the clipboard stays. */
	public Cut(): string {
		const copied = this.Copy();
		const name = this._clipboard.Name;
		if (name === undefined) return copied;
		const removed = this.Delete();
		if (!removed.endsWith(" deleted")) return removed;
		return `${name} cut`;
	}

	public CanPaste(): boolean {
		return this._clipboard.CanPaste();
	}

	public Paste(): string {
		return this._clipboard.Paste();
	}

	public Duplicate(): string {
		return this._clipboard.Duplicate();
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
		this._history.Record({ Kind: "rename", Before: before, After: name });
		return `Name set to ${name}`;
	}

	public ResetTransform(): string {
		return this._transforms.ResetTransform();
	}

	public Add(name: string): string {
		return this._components.Add(name, this.Catalog);
	}

	public Remove(type: string): string {
		return this._components.Remove(type);
	}

	public Write(): string {
		return WriteScene(this.Scene);
	}

	/** Opens shared scene text. A placed copy is left, and its undo is not kept here. */
	public OpenText(text: string): boolean {
		const read = ReadScene(text);
		if (!read.Scene) return false;
		this.Scene.Entities.splice(0, this.Scene.Entities.length, ...read.Scene.Entities);
		this._history.Restore([], []);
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
			...this._history.Snapshot(),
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
		this._history.Restore(parsed.Undo as HistoryStep[], parsed.Redo as HistoryStep[]);
		const localId = typeof parsed.SelectedLocalId === "string" ? parsed.SelectedLocalId : "";
		if (localId && this.SelectLocal(localId)) return true;
		if (typeof parsed.SelectedName === "string" && this.Select(parsed.SelectedName)) return true;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
		return true;
	}

	private Entity(): TextEntity | undefined {
		return this.Scene.Entities.find((entity) => entity.Name === this.Selected);
	}

	private Apply(step: HistoryStep, forward: boolean): boolean {
		const selected = ApplyHistoryStep(this.Scene.Entities, step, forward);
		if (selected === undefined) return false;
		this.Selected = selected;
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
