// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import type { FScriptCatalogEntry } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { PatchMapSceneSource, ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { ProjectScriptTypeBodies } from "../Source/EditorProjectScriptTypes";

const mesh: FScriptCatalogEntry = {
	Name: "CProbeMesh", File: "C:/Game/Source/Mesh.ts", Export: "CProbeMesh", Module: "Game",
	Text: "class CProbeMesh extends CMeshRenderer {\n // @Expose\n public Gain = 1;\n // @Expose\n public Preset = 'Box';\n}",
	ScriptAliases: ["CLegacyMesh"], DisplayName: "Probe Geometry", RenderOwnership: "Mesh Renderer",
};
const material: FScriptCatalogEntry = {
	Name: "CProbeMaterial", File: "C:/Game/Source/Material.ts", Export: "CProbeMaterial", Module: "Game",
	Text: "class CProbeMaterial extends CMaterial {\n // @Expose\n public Gloss = 1;\n // @Expose\n public Color = [1,1,1];\n}",
	ScriptAliases: ["CLegacyMaterial"], DisplayName: "Probe Surface", RenderOwnership: "Material",
};

function MakeSession(components: readonly unknown[]) {
	const source = JSON.stringify({
		version: 1, coordinateVersion: 2, id: "compiler-render", name: "Compiler Render", description: "",
		entities: [{ name: "Object", localEntityId: "object", components }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	return { source, session: new CSSceneEditorSession(scene, "", "") };
}

it.each([
	["CProbeMesh", "CProbeMaterial"],
	["Probe Mesh", "Probe Material"],
	["Probe Geometry", "Probe Surface"],
	["CLegacyMesh", "CLegacyMaterial"],
])("projects real render ownership through exact authored keys %s / %s", (meshKey, materialKey) => {
	const { source, session } = MakeSession([
		{ type: meshKey, props: { Preset: "Sphere", Gain: 7 } },
		{ type: materialKey, props: { Color: [0.2, 0.5, 0.7], Gloss: 9 } },
	]);
	expect(session.Marks()).toEqual([]);
	session.SetTypes(ProjectScriptTypeBodies([mesh, material]));
	expect(session.Marks()).toEqual([expect.objectContaining({
		Name: "Object", Shape: { Kind: "Sphere", Diameter: 1 },
		ModelBounds: { Center: [0, 0, 0], Size: [1, 1, 1] }, Color: [0.2, 0.5, 0.7],
	})]);
	const rows = session.Rows();
	expect(rows).toEqual(expect.arrayContaining([
		expect.objectContaining({ Declared: meshKey + ".Preset", Kind: "mesh-preset", Text: "Sphere", Editable: true }),
		expect.objectContaining({ Declared: meshKey + ".Model", Kind: "mesh-model", Editable: true }),
		expect.objectContaining({ Declared: materialKey + ".Color", Kind: "material-color", Text: "[0.2,0.5,0.7]", Editable: true }),
		expect.objectContaining({ Declared: meshKey + ".Gain", Text: "7", Editable: true }),
		expect.objectContaining({ Declared: materialKey + ".Gloss", Text: "9", Editable: true }),
	]));
	expect(rows.filter(row => row.Declared === meshKey + ".Preset")).toHaveLength(1);
	expect(rows.filter(row => row.Declared === materialKey + ".Color")).toHaveLength(1);
	const before = session.Write();
	expect(session.Edit(meshKey + ".Preset", "Not a mesh")).toBe("Choose a mesh preset.");
	expect(session.Edit(meshKey + ".Model", "../Prop.gltf")).toContain(".gltf");
	expect(session.Edit(materialKey + ".Color", "[2,0,0]")).toBe("Choose a valid material color.");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
	expect(session.Edit(materialKey + ".Color", "[1,0,0]")).toContain("set to");
	expect(session.Marks()[0]?.Color).toEqual([1, 0, 0]);
	expect(session.Undo()).toContain("undone");
	expect(session.Marks()[0]?.Color).toEqual([0.2, 0.5, 0.7]);
	expect(session.Redo()).toContain("redone");
	expect(session.Edit(meshKey + ".Preset", "Box")).toContain("set to");
	expect(session.Marks()[0]?.Shape).toEqual({ Kind: "Box", Size: [1, 1, 1] });
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities[0].components).toEqual([
		{ type: meshKey, props: { Preset: "Box", Gain: 7 } },
		{ type: materialKey, props: { Color: [1, 0, 0], Gloss: 9 } },
	]);
	session.SetTypes([]);
	expect(session.Marks()).toEqual([]);
	expect(session.Rows().some(row => row.Kind === "mesh-preset" || row.Kind === "material-color")).toBe(false);
});

it.each(["Legacy Mesh", "Other.CLegacyMesh"])("does not invent a render identity for %s", (key) => {
	const { session } = MakeSession([{ type: key, props: { Preset: "Sphere" } }]);
	session.SetTypes(ProjectScriptTypeBodies([mesh]));
	expect(session.Marks()).toEqual([]);
	expect(session.Rows().some(row => row.Kind === "mesh-preset")).toBe(false);
});

it("does not treat a managed alias or an ordinary compiler class as a mesh renderer", () => {
	const { session } = MakeSession([
		{ type: "CSharpComponent", props: { Class: "CLegacyMesh", Fields: { Preset: "Sphere" } } },
		{ type: "Mesh Renderer", props: { Preset: "Box" } },
	]);
	session.SetTypes(ProjectScriptTypeBodies([mesh, {
		Name: "CMeshRenderer", File: "C:/Game/Source/Plain.ts", Export: "CMeshRenderer", Module: "Game",
		Text: "class CMeshRenderer extends CComponent {}",
	}]));
	expect(session.Marks()).toEqual([]);
	expect(session.Rows().some(row => row.Kind === "mesh-preset")).toBe(false);
});

it("does not project an ambiguous or disabled compiler render identity", () => {
	const { session } = MakeSession([{ type: "MeshRenderer", props: { Preset: "Sphere" } }]);
	const types = ProjectScriptTypeBodies([
		{ ...mesh, ScriptAliases: ["MeshRenderer"] },
		{ Name: "COther", File: "C:/Game/Source/Other.ts", Export: "COther", Module: "Game",
			Text: "class COther extends CComponent {}", ScriptAliases: ["MeshRenderer"] },
	]);
	for (const order of [types, [...types].reverse(), [{ ...types[0]!, Selectable: false, UnavailableModule: "Disabled" }]]) {
		session.SetTypes(order);
		const before = session.Write();
		expect(session.Marks()).toEqual([]);
		expect(session.Rows().some(row => row.Kind === "mesh-preset")).toBe(false);
		expect(session.Edit("MeshRenderer.Preset", "Box")).toBe("That field is not on this entity.");
		expect(session.Write()).toBe(before);
		expect(session.CanUndo()).toBe(false);
	}
	session.SetTypes([types[0]!]);
	expect(session.Marks()[0]?.Shape?.Kind).toBe("Sphere");
});

it.each(["StaticBody", "Kinematic Body"])("uses exact inherited renderer identity for %s convex collision", (bodyType) => {
	const { session } = MakeSession([
		{ type: "MeshRenderer", props: { Preset: "Box" } },
		{ type: "CLegacyMesh", props: { Preset: "Sphere" } },
		{ type: bodyType, props: { CollisionMode: "Convex", CollisionRenderer: 1, ShowCollision: true } },
	]);
	session.SetTypes(ProjectScriptTypeBodies([mesh]));
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: bodyType + ".CollisionRenderer", Text: "1", Editable: true,
		Choices: [
			{ Value: "", Label: "Last renderer (Sphere)" },
			{ Value: "0", Label: "1. Box" }, { Value: "1", Label: "2. Sphere" },
		],
	}));
	expect(session.Marks()[0]?.Collision).toEqual({ Kind: "Sphere", Diameter: 1 });
	const before = session.Write();
	expect(session.Remove("MeshRenderer")).toContain(bodyType + " requires");
	expect(session.Remove("CLegacyMesh")).toContain(bodyType + " requires");
	expect(session.Edit(bodyType + ".CollisionRenderer", "2")).toBe("Choose a renderer from this entity.");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
	expect(session.Edit(bodyType + ".CollisionRenderer", "0")).toContain("set to");
	expect(session.Marks()[0]?.Collision?.Kind).toBe("Box");
	expect(session.Edit(bodyType + ".CollisionRenderer", "1")).toContain("set to");
	expect(session.Marks()[0]?.Collision?.Kind).toBe("Sphere");
	expect(session.Edit(bodyType + ".CollisionMode", "Simple")).toContain("set to");
	expect(session.Remove("CLegacyMesh")).toBe("CLegacyMesh removed");
	expect(session.Undo()).toBe("CLegacyMesh undone");
	const body = session.Scene.Entities[0]!.Components.find(component => component.Type === bodyType)!;
	body.Props.CollisionMode = "Convex";
	const restored = session.Write();
	expect(session.Redo()).toContain(bodyType + " requires");
	expect(session.CanRedo()).toBe(true);
	expect(session.Write()).toBe(restored);
});
