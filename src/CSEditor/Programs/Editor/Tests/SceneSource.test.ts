// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { ReadSceneSource, PatchSceneSource } from "../../../Modules/SceneEdit/Source/SceneSource";
import type { FTextEntity } from "../../../Modules/SceneEdit/Source/SceneText";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";

function Read(text: string): FTextEntity[] {
	const result = ReadSceneSource(text);
	if ("Error" in result) throw new Error(result.Error);
	return result.Entities;
}

describe("TypeScript scene source editing", () => {
	it("uses component and scene basis for triangle preview independently of entity pose", () => {
		for (const [sceneVersion, entityVersion, componentOption, expected] of [
			[2, 1, "", [1, 3, -2, 4, 6, -5, 7, 9, -8]],
			[1, 2, "", [1, 2, 3, 4, 5, 6, 7, 8, 9]],
			[1, 1, ", { coordinateVersion: 2 }", [1, 3, -2, 4, 6, -5, 7, 9, -8]],
			[2, 2, ", { coordinateVersion: 1 }", [1, 2, 3, 4, 5, 6, 7, 8, 9]],
		] as const) {
			const source = `export const scene = { coordinateVersion: ${sceneVersion}, entities: [Ent("A", [Comp(MeshRenderer, { Mesh: { shape: 4, vertices: [1,2,3,4,5,6,7,8,9] }, Color: [1,0,1] }${componentOption})], { coordinateVersion: ${entityVersion}, position: [0,0,0] })] };`;
			const entities = Read(source);
			expect(new CSSceneEditorSession({ Entities: entities }).Marks()[0]).toMatchObject({ Triangles: expected, Color: [1, 0, 1] });
			expect(PatchSceneSource(source, entities)).toEqual({ Text: source });
			const mesh = entities[0]!.Components[0]!.Props.Mesh as { vertices: number[] };
			mesh.vertices[0] = 42;
			expect(new CSSceneEditorSession({ Entities: entities }).Marks()[0]?.Triangles?.[0]).toBe(42);
		}
		const ambiguous = Read('export const scene = { entities: [Ent("A", [Comp(MeshRenderer, { Mesh: { shape: 4, vertices: [1,2,3,4,5,6,7,8,9] } }, { ...options })], { position: [0,0,0] })] };');
		expect(new CSSceneEditorSession({ Entities: ambiguous }).Marks()[0]?.Triangles).toBeUndefined();
	});
	it("updates triangle selection bounds from the current vertices", () => {
		const text = `export const scene = { coordinateVersion: 2, entities: [
			Ent("A", [Comp(MeshRenderer, { Mesh: { shape: 4, vertices: [0,0,0,-4,0,-2,0,6,-4] } })], { position: [1,0,2] })
		] };`;
		const entities = Read(text);
		const session = new CSSceneEditorSession({ Entities: entities });
		expect(session.Marks()[0]?.ModelBounds).toEqual({ Center: [-2, -2, -3], Size: [4, 4, 6] });
		const mesh = entities[0]!.Components[0]!.Props.Mesh as { vertices: number[] };
		mesh.vertices[3] = -8;
		expect(session.Marks()[0]?.ModelBounds).toEqual({ Center: [-4, -2, -3], Size: [8, 4, 6] });
	});

	it("preserves mixed triangle component coordinates when editing and reopening a scene", () => {
		const source = `export const scene = { coordinateVersion: 1, entities: [
  Ent("Mixed", [Comp(MeshRenderer, { Mesh: { shape: 4, vertices: [0,0,0,-4,0,-2,0,6,-4] } }, { coordinateVersion: 2 })], { coordinateVersion: 2, position: [0,0,2] })
] };`;
		const session = new CSSceneEditorSession({ Entities: Read(source) });
		expect(session.ApplyInspectorTransform({ "Transform.Position/0": "1" })).toBe("Mixed transformed");
		const saved = PatchSceneSource(source, session.Scene.Entities);
		if (!("Text" in saved)) throw new Error(saved.Error);
		expect(saved.Text).toContain("coordinateVersion: 1");
		expect(saved.Text).toContain("coordinateVersion: 2");
		const reopened = new CSSceneEditorSession({ Entities: Read(saved.Text) });
		expect(reopened.Marks()[0]).toMatchObject({ X: 1, Y: 2, Z: 0, Triangles: [0,0,0,-4,-2,0,0,-4,-6] });
		expect(PatchSceneSource(saved.Text, reopened.Scene.Entities)).toEqual({ Text: saved.Text });
	});

	it("places an imported model and restores it through undo and redo", () => {
		const session = new CSSceneEditorSession({ Entities: [] });
		expect(session.PlaceModel("Source/not.glb")).toBe("Choose a model in Content.");
		expect(session.PlaceModel("Content/Models/model.gltf")).toBe("model added");
		expect(session.Marks()[0]).toMatchObject({ X: 0, Y: 0, Z: 0, Model: { RootUrl: "Content/Models/", Filename: "model.gltf" } });
		expect(session.Undo()).toBe("model undone");
		expect(session.Scene.Entities).toHaveLength(0);
		expect(session.Redo()).toBe("model redone");
		expect(session.Marks()[0]?.Model?.Filename).toBe("model.gltf");
	});

	it("appends a literal model without rewriting a legacy scene", () => {
		const text = `import { Ent, Comp } from "@cse/core/Engine/Core/EntityManifest";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
export const scene = { entities: [
  Ent("Existing", [], { position: [1, 2, 3] }), // keep
] };`;
		const entities = Read(text);
		entities.push({ Name: "Model", Position: [2, 4, -3], Components: [{ Kind: "comp", Type: "MeshRenderer", Props: { Mesh: { shape: 5, rootUrl: "Content/Models/", sceneFilename: "model.gltf" } } }] });
		const saved = PatchSceneSource(text, entities);
		expect(saved).toHaveProperty("Text");
		if ("Text" in saved) {
			expect(saved.Text).toContain('Ent("Existing", [], { position: [1, 2, 3] }), // keep');
			expect(saved.Text).toContain("coordinateVersion: 2, position: [2, 3, 4]");
			expect(Read(saved.Text)).toEqual(entities);
			expect(PatchSceneSource(saved.Text, entities)).toEqual({ Text: saved.Text });
		}
		const noImports = 'export const scene = { entities: [] };';
		const imported = PatchSceneSource(noImports, [entities[1], { ...entities[1]!, Name: "Second", Rotation: [0, 0, 0, 1] }]);
		expect(imported).toHaveProperty("Text");
		if ("Text" in imported) {
			expect(imported.Text).toContain('import { Ent, Comp } from "@cse/core/Engine/Core/EntityManifest";');
			expect(imported.Text).toContain('import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";');
			expect(Read(imported.Text)).toEqual([entities[1], { ...entities[1]!, Name: "Second", Rotation: [0, 0, 0, 1] }]);
		}
		expect(PatchSceneSource('const MeshRenderer = 1; export const scene = { entities: [] };', [entities[1]])).toHaveProperty("Error");
	});

	it("retains a literal glTF mesh reference through scene loading and editing", () => {
		const text = `export const scene = { coordinateVersion: 2, entities: [
  Ent("Model", [Comp(MeshRenderer, { Mesh: { shape: 5, rootUrl: "Content/Models/", sceneFilename: "asymmetric.gltf" } })], { position: [2, 3, 4] }),
] };`;
		const session = new CSSceneEditorSession({ Entities: Read(text) });
		expect(session.Marks()[0]).toMatchObject({ Model: { RootUrl: "Content/Models/", Filename: "asymmetric.gltf" } });
		expect(session.ApplyInspectorTransform({ "Transform.Position/1": "7" })).toBe("Model transformed");
		const saved = PatchSceneSource(text, session.Scene.Entities);
		expect(saved).toHaveProperty("Text");
		if ("Text" in saved) {
			const reopened = new CSSceneEditorSession({ Entities: Read(saved.Text) });
			expect(reopened.Marks()[0]).toMatchObject({ Model: { RootUrl: "Content/Models/", Filename: "asymmetric.gltf" }, X: 2, Y: 4, Z: -7 });
		}
	});

	it("honors each entity pose version when opening and saving mixed-basis scenes", () => {
		for (const [sceneVersion, entityVersion] of [[1, 2], [2, 1]] as const) {
			const text = `export const scene = { coordinateVersion: ${sceneVersion}, entities: [
  Ent("Mixed", [], { coordinateVersion: ${entityVersion}, position: [2, 3, 5], rotation: [0, 0, 0, 1] }),
] };`;
			const entities = Read(text);
			expect(entities[0]!.Position).toEqual(entityVersion === 2 ? [2, 5, -3] : [2, 3, 5]);
			expect(PatchSceneSource(text, entities)).toEqual({ Text: text });
			const session = new CSSceneEditorSession({ Entities: entities });
			expect(session.ApplyInspectorTransform({ "Transform.Position/1": "9" })).toBe("Mixed transformed");
			const saved = PatchSceneSource(text, session.Scene.Entities);
			expect(saved).toHaveProperty("Text");
			if ("Text" in saved) {
				expect(saved.Text).toContain(`coordinateVersion: ${entityVersion}`);
				expect(saved.Text).toContain(entityVersion === 2 ? "position: [2, 9, 5]" : "position: [2, 3, -9]");
				expect(Read(saved.Text)).toEqual(session.Scene.Entities);
			}
		}
		expect(ReadSceneSource('Ent("A", [], { coordinateVersion: Version, position: [1, 2, 3] })')).toHaveProperty("Error");
		expect(ReadSceneSource('Ent("A", [], { coordinateVersion: 1, coordinateVersion: 2 })')).toHaveProperty("Error");
		expect(ReadSceneSource('Ent("A", [], { coordinateVersion: 2, ...options })')).toHaveProperty("Error");
		expect(ReadSceneSource('Ent("A", [], { ...options, coordinateVersion: 2 })')).toHaveProperty("Error");
		expect(ReadSceneSource('Ent("A", [], { [key]: 2 })')).toHaveProperty("Error");
	});

	it("refuses scene versions hidden by expressions or ambiguous properties", () => {
		for (const text of [
			'const scene = { ...base, entities: [Ent("A", [])] };',
			'const scene = { coordinateVersion: 2, ...base, entities: [Ent("A", [])] };',
			'const scene = { [key]: 2, entities: [Ent("A", [])] };',
			'const scene = { coordinateVersion: Version, entities: [Ent("A", [])] };',
			'const scene = { coordinateVersion: 1, coordinateVersion: 2, entities: [Ent("A", [])] };',
		]) expect(ReadSceneSource(text)).toHaveProperty("Error");
	});

	it("edits a version 2 scene in Blender axes and saves its original coordinate format", () => {
		const text = `export const scene = { coordinateVersion: 2, entities: [
  StaticBox("Platform", [2, 4, 1], [3, 5, 7], [0.1, 0.2, 0.3]),
] };`;
		const entities = Read(text);
		expect(entities[0]).toMatchObject({ Position: [3, 7, -5], Size: [2, 1, 4] });
		expect(PatchSceneSource(text, entities)).toEqual({ Text: text });
		const session = new CSSceneEditorSession({ Entities: entities });
		const field = (name: string) => session.Rows().find((row) => row.Name === name)?.Text;
		expect(field("Position.y")).toBe("5");
		expect(field("Position.z")).toBe("7");
		expect(field("Size.z")).toBe("1");
		expect(session.ApplyInspectorTransform({ "Transform.Position/2": "8", "Transform.Size/1": "6" })).toBe("Platform transformed");
		expect(PatchSceneSource(text, session.Scene.Entities)).toEqual({
			Text: text.replace("[2, 4, 1], [3, 5, 7]", "[2, 6, 1], [3, 5, 8]"),
		});
	});
	const source = `import { Ent, Comp } from "@cse/core/manifest";
// Ent("Comment", []) must not become an entity.
const note = 'Ent("Text", [])';
export const scene = { entities: [
  Ent('Player', [Comp(MeshRenderer, { Mesh: MeshForShape(shape), Power: 1, Enabled: false, Empty: null })], {
    position: [0, 1, 2], // keep the comment
    localEntityId: "player-01", tags: MakeTags("(parent)")
  }),
  StaticBox("Floor", [12, 1, 12], [0, -0.5, 0], [0.4, 0.5, 0.6]),
] };\n`;
	it("changes only requested literals, preserving imports, IDs, comments and executable expressions", () => {
		const entities = Read(source);
		expect(entities.map((item) => item.Name)).toEqual(["Player", "Floor"]);
		expect(entities[0]!.Components[0]!.Props).toEqual({ Power: 1, Enabled: false, Empty: null });
		expect(PatchSceneSource(source, entities)).toEqual({ Text: source });
		entities[0]!.Position = [3, 4, 5];
		entities[0]!.Components[0]!.Props.Power = 2;
		entities[1]!.Position = [6, -0.5, 7];
		const changed = PatchSceneSource(source, entities);
		expect(changed).toEqual({ Text: source.replace("position: [0, 1, 2]", "position: [3, 4, 5]").replace("Power: 1", "Power: 2").replace("[0, -0.5, 0]", "[6, -0.5, 7]") });
		expect("Text" in changed && Read(changed.Text)).toEqual(entities);
	});

	it("adds literal transform options without rewriting trailing commas or comments", () => {
		for (const text of ['export const s = Ent("A", []);', 'export const s = Ent("A", [], /* tail */);', 'Ent("A", [], { tags: GetTags(), /* tail */ })', 'Ent("A", [], {})']) {
			const entities = Read(text);
			entities[0]!.Position = [1, 2, 3];
			entities[0]!.Rotation = [0, 0, 0, 1];
			const result = PatchSceneSource(text, entities);
			expect(result).toHaveProperty("Text");
			if ("Text" in result) {
				expect(Read(result.Text)[0]).toMatchObject({ Position: [1, 2, 3], Rotation: [0, 0, 0, 1] });
				if (text.includes("/* tail */")) expect(result.Text).toContain("/* tail */");
			}
		}
	});

	it("round trips viewport rotation on static boxes with and without legacy options", () => {
		const constructors = [
			'StaticBox("Block", [3, 1, 4], [0, 0, 0], [1, 1, 1])',
			'StaticBox("Block", [3, 1, 4], [0, 0, 0], [1, 1, 1], { rotationX: -1, /* keep */ })',
		];
		for (const text of constructors) {
			const entities = Read(text);
			if (text.includes("rotationX")) expect(entities[0]!.Rotation?.[0]).toBeCloseTo(Math.sin(-0.5));
			entities[0]!.Rotation = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
			entities[0]!.Size = [3, 1, 8];
			const result = PatchSceneSource(text, entities);
			expect(result).toHaveProperty("Text");
			if ("Text" in result) {
				expect(Read(result.Text)).toEqual(entities);
				if (text.includes("rotationX")) expect(result.Text).toContain("rotationX: -1, /* keep */");
			}
		}
	});

	it("round trips nested literal data and safely represents a __proto__ data property", () => {
		const text = 'Ent("A", [Comp(Script, { Data: { list: [1, false, null, "x"] } }), CSharp("Game.B", {})])';
		const entities = Read(text);
		entities[0]!.Components[0]!.Props.Data = JSON.parse('{"__proto__":{"test":true},"list":[-2,true,null,"y"]}');
		entities[0]!.Components[1]!.Props.Power = 3;
		const result = PatchSceneSource(text, entities);
		expect(result).toHaveProperty("Text");
		if ("Text" in result) {
			expect(result.Text).toContain('["__proto__"]');
			expect(Read(result.Text)).toEqual(entities);
		}
	});

	it("refuses unknown-expression replacement and unsupported structure instead of losing source", () => {
		for (const text of ['Ent("A", [], Options())', 'Ent("A", [], {...options})']) expect(ReadSceneSource(text)).toHaveProperty("Error");
		for (const text of ['Ent("A", [], { position: Position() })', 'Ent("A", [], { position: [0,0,0], position: [1,1,1] })']) {
			const entities = Read(text);
			entities[0]!.Position = [4, 5, 6];
			expect(PatchSceneSource(text, entities)).toHaveProperty("Error");
		}
		const entities = Read(source);
		const cases = [[], [...entities].reverse(), [{ ...entities[0], Name: "Renamed" }, entities[1]], [{ ...entities[0], LocalId: "changed" }, entities[1]], null];
		for (const current of cases) expect(PatchSceneSource(source, current)).toHaveProperty("Error");
		entities[0]!.Components.push({ Kind: "comp", Type: "New", Props: {} });
		expect(PatchSceneSource(source, entities)).toHaveProperty("Error");
	});

	it("rejects invalid source and invalid numeric values, and accepts an empty scene", () => {
		expect(ReadSceneSource('Ent("A", []); Ent("A", []);')).toHaveProperty("Error");
		expect(ReadSceneSource('const scene = Ent("A", [')).toHaveProperty("Error");
		expect(ReadSceneSource('export const scene = { entities: [] };')).toEqual({ Entities: [] });
		expect(PatchSceneSource('export const scene = { entities: [] };', [])).toHaveProperty("Text");
		const entities = Read(source);
		entities[0]!.Position = [NaN, 0, 0];
		expect(PatchSceneSource(source, entities)).toHaveProperty("Error");
		entities[0]!.Position = [0, 1, 2];
		entities[0]!.Rotation = [0, 0, 0, 2];
		expect(PatchSceneSource(source, entities)).toHaveProperty("Error");
	});
});
