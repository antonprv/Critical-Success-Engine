// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CopyValue, FieldsFromCSharp, FieldsFromTypeScript, type Json } from "../../Inspector/Source/Expose";
import { AddComponent, ComponentCatalog, type ComponentKind } from "./Components";
import { ReadScene, WriteScene, type TextEntity, type TextScene } from "./SceneText";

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
}

/** The open fixture: graph selection, inspector rows, and writing a public field. */
export class EditorSession {
	public readonly Scene: TextScene;
	public readonly Catalog: ComponentKind[];
	public Selected = "";
	private readonly _typescript: string;
	private readonly _csharp: string;
	private readonly _types = new Map<string, { Language: "ts" | "csharp"; Text: string; }>();
	private readonly _undo: { Name: string; X: number; Z: number; NextX: number; NextZ: number; }[] = [];
	private readonly _redo: { Name: string; X: number; Z: number; NextX: number; NextZ: number; }[] = [];

	public constructor(text = SampleSceneText, typescript = SampleTypeScript, csharp = SampleCSharp) {
		const read = ReadScene(text);
		this.Scene = read.Scene ?? { Entities: [] };
		this.Catalog = ComponentCatalog(typescript, csharp);
		this._typescript = typescript;
		this._csharp = csharp;
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
	}

	/** Class texts used instead of the fixture sources when the project has that class. */
	public SetTypes(entries: readonly { Name: string; Language: "ts" | "csharp"; Text: string; }[]): void {
		this._types.clear();
		for (const entry of entries) this._types.set(entry.Name, entry);
	}

	/** Moves an entity in the ground plane. Y stays as it was. */
	public Move(name: string, x: number, z: number): string {
		const entity = this.Scene.Entities.find((entry) => entry.Name === name);
		if (!entity?.Position) return "That entity has no position.";
		if (!Number.isFinite(x) || !Number.isFinite(z)) return "That position is not a number.";
		if (entity.Position[0] !== x || entity.Position[2] !== z) {
			this._undo.push({ Name: name, X: entity.Position[0], Z: entity.Position[2], NextX: x, NextZ: z });
			this._redo.length = 0;
			entity.Position = [x, entity.Position[1], z];
		}
		this.Selected = name;
		return `${name} moved`;
	}

	public CanUndo(): boolean { return this._undo.length > 0; }
	public CanRedo(): boolean { return this._redo.length > 0; }

	public Undo(): string {
		const step = this._undo.pop();
		if (!step) return "Nothing to undo.";
		const entity = this.Scene.Entities.find((entry) => entry.Name === step.Name);
		if (!entity?.Position) return "Nothing to undo.";
		entity.Position = [step.X, entity.Position[1], step.Z];
		this._redo.push(step);
		this.Selected = step.Name;
		return `${step.Name} undone`;
	}

	public Redo(): string {
		const step = this._redo.pop();
		if (!step) return "Nothing to redo.";
		const entity = this.Scene.Entities.find((entry) => entry.Name === step.Name);
		if (!entity?.Position) return "Nothing to redo.";
		entity.Position = [step.NextX, entity.Position[1], step.NextZ];
		this._undo.push(step);
		this.Selected = step.Name;
		return `${step.Name} redone`;
	}

	public Names(): string[] {
		return this.Scene.Entities.map((entity) => entity.Name);
	}

	/** Top-view marks. X is east, Z is north. Entities without a position are omitted. */
	public Marks(): { Name: string; X: number; Z: number; }[] {
		const marks: { Name: string; X: number; Z: number; }[] = [];
		for (const entity of this.Scene.Entities) {
			if (!entity.Position) continue;
			marks.push({ Name: entity.Name, X: entity.Position[0], Z: entity.Position[2] });
		}
		return marks;
	}

	public Select(name: string): boolean {
		if (!this.Scene.Entities.some((entity) => entity.Name === name)) return false;
		this.Selected = name;
		return true;
	}

	public Rows(): InspectorRow[] {
		const entity = this.Entity();
		if (!entity) return [];
		const rows: InspectorRow[] = [];
		if (entity.Position) {
			rows.push(
				{ Name: "Position.x", Declared: "Transform.Position/0", Editable: false, Text: String(entity.Position[0]) },
				{ Name: "Position.y", Declared: "Transform.Position/1", Editable: false, Text: String(entity.Position[1]) },
				{ Name: "Position.z", Declared: "Transform.Position/2", Editable: false, Text: String(entity.Position[2]) },
			);
		}
		for (const component of entity.Components) {
			const className = component.Type.split(".").pop() ?? component.Type;
			const known = this._types.get(className);
			const text = known?.Text ?? ClassBody(component.Kind === "csharp" ? this._csharp : this._typescript, className);
			const language = known?.Language ?? component.Kind;
			const fields = language === "csharp" ? FieldsFromCSharp(text) : FieldsFromTypeScript(text);
			if (fields.Fields.length === 0) {
				rows.push({ Name: component.Type, Declared: component.Type, Editable: false, Text: component.Kind });
			} else for (const field of fields.Fields) {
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
				rows.push({
					Name: field.Name,
					Declared: head,
					Editable: field.Editable,
					Text: TextOf(value),
				});
			}
			for (const [key, value] of Object.entries(component.Props)) {
				const head = `${component.Type}.${key}`;
				if (rows.some((row) => row.Declared === head || row.Declared.startsWith(`${head}/`))) continue;
				if (value !== null && typeof value === "object") Flatten(rows, key, head, value, false);
				else rows.push({ Name: key, Declared: head, Editable: false, Text: TextOf(value) });
			}
		}
		return rows;
	}

	/** Writes one public field. A private field or a bad number is refused. */
	public Edit(declared: string, text: string): string {
		const row = this.Rows().find((entry) => entry.Declared === declared);
		if (!row) return "That field is not on this entity.";
		if (!row.Editable) return `${row.Name} is visible and cannot be edited.`;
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
		if (rest.length === 0) component.Props[field] = value;
		else {
			const root = component.Props[field];
			if (root === null || typeof root !== "object") return "That field is not on this entity.";
			WriteAt(root, rest, value);
		}
		return `${row.Name} set to ${text}`;
	}

	public Add(name: string): string {
		const entity = this.Entity();
		if (!entity) return "Select an entity first.";
		const added = AddComponent(entity, this.Catalog, name);
		if (!added.Entity || added.Error) return added.Error ?? "That component was not added.";
		const index = this.Scene.Entities.findIndex((entry) => entry.Name === entity.Name);
		this.Scene.Entities[index] = added.Entity;
		return `${name} added`;
	}

	public Write(): string {
		return WriteScene(this.Scene);
	}

	private Entity(): TextEntity | undefined {
		return this.Scene.Entities.find((entity) => entity.Name === this.Selected);
	}
}

function Flatten(rows: InspectorRow[], name: string, head: string, value: object, editable: boolean): void {
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			const declared = `${head}/${index}`;
			if (item !== null && typeof item === "object") Flatten(rows, `${name}[${index}]`, declared, item, editable);
			else rows.push({ Name: `${name}[${index}]`, Declared: declared, Editable: editable, Text: TextOf(item as Json) });
		});
		return;
	}
	for (const [key, item] of Object.entries(value)) {
		const declared = `${head}/${key}`;
		if (item !== null && typeof item === "object") Flatten(rows, `${name}.${key}`, declared, item, editable);
		else rows.push({ Name: `${name}.${key}`, Declared: declared, Editable: editable, Text: TextOf(item as Json) });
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
