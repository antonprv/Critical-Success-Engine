// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FieldsFromCSharp, FieldsFromTypeScript, type Json } from "../../Inspector/Source/Expose";
import { AddComponent, ComponentCatalog, type ComponentKind } from "./Components";
import { ReadScene, WriteScene, type TextEntity, type TextScene } from "./SceneText";

/** The fixture project the shell edits until a real .cseproject is opened. */
export const SampleSceneText = [
	`Ent("Lamp", [Comp("MeshRenderer", {"Power":1}), CSharp("Game.Lamp", {"Power":2})], { position: [0, 1, 0] })`,
	`Ent("Camera", [Comp("FixedCamera", {"Fov":60})], { position: [0, 2, 4] })`,
].join("\n");

export const SampleTypeScript = `
class MeshRenderer extends Component {
  @Expose
  public Power = 1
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

	public constructor(text = SampleSceneText, typescript = SampleTypeScript, csharp = SampleCSharp) {
		const read = ReadScene(text);
		this.Scene = read.Scene ?? { Entities: [] };
		this.Catalog = ComponentCatalog(typescript, csharp);
		this.Selected = this.Scene.Entities[0]?.Name ?? "";
	}

	public Names(): string[] {
		return this.Scene.Entities.map((entity) => entity.Name);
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
		for (const component of entity.Components) {
			const className = component.Type.split(".").pop() ?? component.Type;
			const fields = component.Kind === "csharp"
				? FieldsFromCSharp(ClassBody(SampleCSharp, className))
				: FieldsFromTypeScript(ClassBody(SampleTypeScript, className));
			for (const field of fields.Fields) {
				rows.push({
					Name: field.Name,
					Declared: `${component.Type}.${field.Declared}`,
					Editable: field.Editable,
					Text: TextOf(component.Props[field.Declared]),
				});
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
		const dot = declared.lastIndexOf(".");
		const type = declared.slice(0, dot);
		const field = declared.slice(dot + 1);
		const component = this.Entity()?.Components.find((entry) => entry.Type === type);
		if (!component) return "That field is not on this entity.";
		component.Props[field] = value;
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
