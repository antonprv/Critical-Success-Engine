// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { PatchMapSceneSource, ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { ProjectScriptTypeBodies } from "../Source/EditorProjectScriptTypes";
import { TypeBodies } from "../ProjectServe";

it.each([{}, { Mode: "Idle" }])("uses a managed enum default only for an absent authored field (%j)", fields => {
	const source = JSON.stringify({
		version: 1, id: "enums", name: "Enums", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CSharpComponent", props: { Class: "Game.Probe", Fields: fields } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "Game.Probe", MapKey: "Game.Probe", Language: "csharp", Text: "", bCompilerComponent: true,
		Members: [{ Name: "Mode", DeclaringType: "Game.Probe", Type: "Game.Mode", Kind: "field", Writable: true,
			Exposed: true, DisplayName: null, EnumNames: ["Idle", "true"], EnumDefault: "true" }],
	}]);
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: "Game.Probe.Mode", Kind: "choice", Text: fields.Mode ?? "true",
		Choices: [{ Value: "Idle", Label: "Idle" }, { Value: "true", Label: "true" }],
	}));
	expect(session.Edit("Game.Probe.Mode", "bogus")).toContain("enum");
	expect(session.Scene.Entities[0]!.Components[0]!.Props.Mode).toBe(fields.Mode);
	session.Edit("Game.Probe.Mode", "true");
	expect(session.Scene.Entities[0]!.Components[0]!.Props.Mode).toBe("true");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	expect(saved).toHaveProperty("Text");
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props.Mode).toBe("true");
});

it("keeps authored data on an exact ExposeAs rename and writes the new key", () => {
	const map = JSON.stringify({
		version: 1, id: "rename", name: "Rename", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "LegacyProbe", props: { oldName: "authored", untouched: 3 } },
		] }, { localEntityId: "existing", name: "Existing", components: [
			{ type: "LegacyProbe", props: { oldName: "old", newName: "existing" } },
		] }],
	});
	const scene = ReadMapSceneSource(map);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const source = (name: string) => ({
		Name: "CProbe", Language: "ts" as const, bCompilerComponent: true as const,
		ScriptAliases: ["LegacyProbe"],
		Text: `class CProbe {\n//@ExposeAs("Stable name") public ${name} = "default";\n}`,
	});
	session.SetTypes([source("oldName")]);
	expect(session.Edit("LegacyProbe.oldName", "edited")).toContain("set to");
	session.SetTypes([source("newName")]);
	expect(session.Undo()).toContain("undone");
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: "LegacyProbe.newName", Text: "authored",
	}));
	const saved = PatchMapSceneSource(map, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities[0].components[0]).toEqual({
		type: "LegacyProbe", props: { newName: "authored", untouched: 3 },
	});
	expect(JSON.parse(saved.Text).entities[1].components[0].props).toEqual({
		oldName: "old", newName: "existing",
	});
	expect(session.Redo()).toContain("redone");
	expect(session.Rows()).toContainEqual(expect.objectContaining({
		Declared: "LegacyProbe.newName", Text: "edited",
	}));
	session.SetTypes([]);
	session.SetTypes([source("unprovenName")]);
	expect(session.Scene.Entities[0]!.Components[0]!.Props).toEqual({ newName: "edited", untouched: 3 });
});

it.each(["component", "entity"])("restores a removed %s using the current ExposeAs field key", (target) => {
	const map = JSON.stringify({
		version: 1, id: "removed", name: "Removed", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { oldName: "authored" } },
		] }],
	});
	const scene = ReadMapSceneSource(map);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const source = (name: string) => ({
		Name: "CProbe", Language: "ts" as const, bCompilerComponent: true as const,
		Text: `class CProbe {\n//@ExposeAs("Stable name") public ${name} = "default";\n}`,
	});
	session.SetTypes([source("oldName")]);
	if (target === "component") expect(session.Remove("CProbe")).toContain("removed");
	else {
		session.Delete();
		expect(session.Scene.Entities).toHaveLength(0);
	}
	session.SetTypes([source("newName")]);
	expect(session.Undo()).toContain("undone");
	expect(session.Scene.Entities[0]!.Components[0]!.Props).toEqual({ newName: "authored" });
});

it("shows literal TS defaults without replacing authored values or running expressions", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "defaults", name: "Defaults", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CDefaults", props: { authored: "" } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "CDefaults", Language: "ts", Text: [
			"class CDefaults {",
			'//@Expose public label: string = "literal value";',
			'//@Expose public authored: string = "fallback";',
			"//@Expose public count = 0;",
			"//@Expose public computed = FetchValue();",
			"}",
		].join("\n"),
	}]);
	const before = session.Write();
	const value = (name: string) => session.Rows().find((row) => row.Declared === "CDefaults." + name)?.Text;
	expect(value("label")).toBe("literal value");
	expect(value("authored")).toBe("");
	expect(value("count")).toBe("0");
	expect(value("computed")).toBe("");
	expect(session.Write()).toBe(before);
});

it("carries registry presentation into component headers and uses a custom fallback for unknown components", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "component-icons", name: "Component Icons", description: "",
		entities: [{ localEntityId: "box", name: "Box", components: [
			{ type: "Mesh Renderer", props: {} },
			{ type: "Missing", props: {} },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "CMeshRenderer", Language: "ts", MapKey: "MeshRenderer", DisplayName: "Mesh Renderer",
		Text: "class CMeshRenderer extends Component {}", Icon: "view_in_ar", Subsystem: "render",
	}]);
	const rows = session.Rows();
	expect(rows).toContainEqual(expect.objectContaining({
		Name: "Mesh Renderer", Declared: "Mesh Renderer", Removable: true, Icon: "view_in_ar", Subsystem: "render",
	}));
	expect(rows).toContainEqual(expect.objectContaining({
		Name: "Missing", Declared: "Missing", Removable: true, Icon: "extension", Subsystem: "custom",
	}));
});

it.each(["StaticBody", "Kinematic Body"])("authors collision settings on %s", (type) => {
	const source = JSON.stringify({
		version: 1, id: "collision", name: "Collision", description: "",
		entities: [{ localEntityId: "body", name: "Body", components: [
			{ type, props: {} },
			{ type: "MeshRenderer", props: { Preset: "Box" } },
			{ type: "Mesh Renderer", props: { Preset: "Sphere" } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const field = (name: string) => session.Rows().find((row) => row.Declared === type + "." + name);
	expect(field("CollisionMode")?.Text).toBe("Simple");
	expect(field("ShowCollision")).toMatchObject({ Kind: "bool", Text: "false" });
	expect(field("CollisionShape")?.Kind).toBe("collision-shape");
	expect(session.Edit(type + ".CollisionShape", "Content/Models/Ramp.gltf")).toContain("set to");
	expect(session.Edit(type + ".CollisionShape", "../Ramp.gltf")).not.toContain("set to");
	session.Edit(type + ".CollisionMode", "Convex");
	expect(field("CollisionShape")).toBeUndefined();
	expect(field("ShowCollision")?.Kind).toBe("bool");
	expect(session.Edit(type + ".ShowCollision", "true")).toContain("set to");
	expect(field("CollisionRenderer")).toMatchObject({
		Text: "",
		Choices: [
			{ Value: "", Label: "Last renderer (Sphere)" },
			{ Value: "0", Label: "1. Box" },
			{ Value: "1", Label: "2. Sphere" },
		],
	});
	expect(session.Edit(type + ".CollisionRenderer", "2")).not.toContain("set to");
	session.Edit(type + ".CollisionRenderer", "0");
	expect(session.Marks().find((mark) => mark.Name === "Body")?.Collision?.Kind).toBe("Box");
	expect(session.Marks().find((mark) => mark.Name === "Body")?.ModelBounds?.Size).toEqual([1, 1, 1]);
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities[0].components[0].props).toEqual({
		CollisionMode: "Convex", CollisionShape: "Content/Models/Ramp.gltf", CollisionRenderer: 0, ShowCollision: true,
	});
	session.Edit(type + ".CollisionRenderer", "");
	expect(session.Scene.Entities[0]?.Components[0]?.Props.CollisionRenderer).toBeNull();
});

it("matches FirstPerson ramp and wall pick bounds to their visible boxes", () => {
	const path = resolve(import.meta.dirname, "../../../../Templates/FirstPerson/Content/Maps/CharacterTest.csemap");
	const scene = ReadMapSceneSource(readFileSync(path, "utf8"));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	for (const name of ["Ramp", "Wall North", "Wall South", "Wall East", "Wall West"]) {
		const mark = session.Marks().find((entry) => entry.Name === name);
		expect(mark?.Shape?.Kind).toBe("Box");
		if (mark?.Shape?.Kind !== "Box") throw new Error(`Missing box for ${name}`);
		expect(mark.ModelBounds).toEqual({ Center: [0, 0, 0], Size: mark.Shape.Size });
	}
	expect(session.Select("Ramp")).toBe(true);
	expect(session.Edit("StaticBody.ShowCollision", "true")).toContain("set to");
	const ramp = session.Marks().find((entry) => entry.Name === "Ramp");
	expect(ramp?.Collision).toEqual(ramp?.Shape);
});

it("projects the current project class instead of the fixture class and uses those rows for edits", () => {
	const session = new CSSceneEditorSession('Ent("Lamp", [Comp("MeshRenderer", {"Power":1,"Lights":[{"On":true}]})])');
	expect(session.Rows().some((row) => row.Declared === "MeshRenderer.Power")).toBe(true);
	session.SetTypes([{
		Name: "MeshRenderer",
		Language: "ts",
		Text: "class MeshRenderer extends Component {\n  @Expose\n  public Lights = [{ On: true }];\n}",
	}]);
	const declared = "MeshRenderer.Lights/0/On";
	expect(session.Rows().find((row) => row.Declared === declared)).toMatchObject({
		Name: "Lights[0].On", Text: "true", Editable: true, Kind: "bool",
	});
	expect(session.Edit("MeshRenderer.Power", "2")).toBe("That field is not on this entity.");
	expect(session.Edit(declared, "false")).toBe("Lights[0].On set to false");
	expect(session.Rows().find((row) => row.Declared === declared)?.Text).toBe("false");
	session.SetTypes([]);
	expect(session.Rows().some((row) => row.Declared === "MeshRenderer.Power")).toBe(true);
});

it("projects read-only nested values and built-in fields without offering unsupported edits", () => {
	const session = new CSSceneEditorSession({
		Entities: [{
			Name: "Box",
			Helper: "StaticBox",
			Components: [
				{ Kind: "comp", Type: "Game.Settings", Props: { Data: { Nested: { Items: [true] } } } },
				{ Kind: "comp", Type: "Missing", Props: { Power: 1 } },
			],
		}],
	}, "class Settings extends Component {\n  @Expose\n  private Data = {};\n}");
	const rows = session.Rows();
	expect(rows.find((row) => row.Declared === "StaticBox.Color")?.Text).toBe("Set in Code");
	expect(rows.find((row) => row.Declared === "Game.Settings.Data/Nested/Items")?.Append).toBe(false);
	const item = rows.find((row) => row.Declared === "Game.Settings.Data/Nested/Items/0");
	expect(item).toMatchObject({ Editable: false, Kind: "bool", Text: "true" });
	expect(item?.Drop).toBeUndefined();
	expect(rows.some((row) => row.Declared === "Missing.Power")).toBe(false);
});

it("keeps existing fields readable while excluding unavailable components from new additions", () => {
	const session = new CSSceneEditorSession('Ent("Lamp", [Comp("RigidBody", {"Mass":2})])');
	const core = { Name: "Follower", Language: "ts" as const, Text: "class Follower extends Component {}" };
	const physics = {
		Name: "RigidBody", Language: "ts" as const,
		Text: "class RigidBody extends Component {\n  @Expose\n  public Mass = 1;\n}",
	};
	session.SetTypes([core, { ...physics, Selectable: false }]);
	expect(session.Catalog.map((entry) => entry.Name)).toEqual(["Follower"]);
	expect(session.Rows().find((row) => row.Declared === "RigidBody.Mass")?.Text).toBe("2");
	expect(session.Add("RigidBody")).toContain("was not added");
	session.SetTypes([core, physics]);
	expect(session.Catalog.map((entry) => entry.Name)).toEqual(["Follower", "RigidBody"]);
});

it("shows declared component names and writes authored TypeScript display keys", () => {
	const types = [
		...TypeBodies('@ShowAs("Tasker")\nexport class CTaskComponent extends Component {\n  @Expose\n  public Power = 2;\n}', "ts"),
		...TypeBodies('[ShowAs("Managed Tasker")]\npublic sealed class CManagedTask : CScriptComponent {\n  [Expose]\n  public int Power = 3;\n}', "csharp"),
	];
	const source = JSON.stringify({
		version: 1, id: "tasks", name: "Tasks", description: "",
		entities: [{ localEntityId: "entity", name: "Entity", components: [] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(types);
	expect(session.Add("CTaskComponent")).toBe("CTaskComponent added");
	expect(session.Add("CManagedTask")).toBe("CManagedTask added");
	expect(session.Rows().filter((row) => row.Removable).map((row) => row.Name))
		.toEqual(["Tasker", "Managed Tasker"]);
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities[0].components).toEqual([
		{ type: "Tasker", props: {} },
		{ type: "CSharpComponent", props: { Class: "CManagedTask", Fields: {} } },
	]);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	const reopenedSession = new CSSceneEditorSession(reopened);
	reopenedSession.SetTypes(types);
	expect(reopenedSession.Rows().some((row) => row.Declared === "Tasker.Power")).toBe(true);
});

it("discovers a component inheriting the previous renderer export", () => {
	const session = new CSSceneEditorSession();
	session.SetTypes([
		...TypeBodies("export class CMeshRenderer extends Component {}\nexport { CMeshRenderer as MeshRenderer };", "ts"),
		...TypeBodies("export class CProjectRenderer extends MeshRenderer {}", "ts"),
	]);
	expect(session.Catalog.map(({ Name }) => Name)).toEqual(["CMeshRenderer", "CProjectRenderer"]);
});

it("keeps scale editable on a default map entity", () => {
	const source = JSON.stringify({
		version: 1, id: "room", name: "Room", description: "", coordinateVersion: 2,
		entities: [{
			localEntityId: "wall", name: "Wall", position: [0, 2, 0],
			components: [
				{ type: "MeshRenderer", props: { Mesh: { shape: 1, size: [4, 0.2, 3] } } },
			],
		}],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	const untouched = PatchMapSceneSource(source, session.Scene.Entities);
	expect(untouched).toEqual({ Text: source });
	expect(session.Rows().filter((row) => row.Declared.startsWith("Transform.Scale/")).map((row) => [row.Text, row.Editable]))
		.toEqual([["1", true], ["1", true], ["1", true]]);
	expect(session.Marks()[0]?.Size).toBeUndefined();
	expect(session.Marks()[0]?.Scale).toEqual([1, 1, 1]);
	expect(session.Edit("Transform.Scale/1", "2")).toBe("Wall transformed");
	expect(session.Rows().find((row) => row.Declared === "Transform.Scale/1")?.Text).toBe("2");
	expect(session.Edit("Transform.Scale/1", "0")).toBe("Scale must be greater than zero.");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities[0].scale).toEqual([1, 2, 1]);
	expect(session.Marks()[0]?.Shape).toMatchObject({ Kind: "Box", Size: [4, 3, 0.4] });
});

it("shows exposed fields for a legacy map key after a component rename", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "legacy", name: "Legacy", description: "",
		entities: [{ localEntityId: "camera", name: "Camera", components: [{ type: "CameraComponent", props: { Fov: 65 } }] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(TypeBodies("export class CCameraComponent extends Component {\n @Expose\n public Fov = 60;\n}\nexport { CCameraComponent as CameraComponent };", "ts"));
	expect(session.Rows()).toContainEqual(expect.objectContaining({ Declared: "CameraComponent.Fov", Text: "65" }));
});

it("resolves legacy managed class identifiers without rewriting authored maps", () => {
	const source = JSON.stringify({
		version: 1, id: "legacy", name: "Legacy", description: "",
		entities: [{ localEntityId: "ball", name: "Ball", components: [
			{ type: "CSharpComponent", props: { Class: "BallWatcher", Fields: { HudKey: "height" } } },
			{ type: "CSharpComponent", props: { Class: "TemplateProject.BallWatcher", Fields: { HudKey: "other" } } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(TypeBodies('[ScriptAlias("BallWatcher")]\n[ScriptAlias("TemplateProject.BallWatcher")]\npublic sealed class CBallWatcher : Component {\n [Expose]\n public string HudKey = "default";\n}', "csharp"));
	expect(session.Catalog.map(({ Name }) => Name)).toEqual(["CBallWatcher"]);
	expect(session.Rows()).toContainEqual(expect.objectContaining({ Declared: "BallWatcher.HudKey", Text: "height" }));
	expect(session.Rows()).toContainEqual(expect.objectContaining({ Declared: "TemplateProject.BallWatcher.HudKey", Text: "other" }));
	expect(PatchMapSceneSource(source, session.Scene.Entities)).toEqual({ Text: source });
	expect(session.Add("CBallWatcher")).toBe("CBallWatcher added");
});

it("writes compiler enum values with their original types", () => {
	const source = JSON.stringify({
		version: 1, id: "enums", name: "Enums", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: {} },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(ProjectScriptTypeBodies([{
		Name: "CProbe", File: "Probe.ts", Export: "CProbe", Module: "Game",
		Text: "class CProbe {\n// @Expose\npublic Mode: EMode = EMode.Numeric;\n}",
		EnumFields: [{ Name: "Mode", Default: 1e30, Choices: [
			{ Name: "Numeric", Value: 1e30 }, { Name: "String", Value: "1e+30" },
		] }],
	}]));
	const row = () => session.Rows().find(entry => entry.Declared === "CProbe.Mode");
	expect(row()).toMatchObject({ Kind: "choice", Text: "1e+30" });
	expect(scene.Entities[0]!.Components[0]!.Props.Mode).toBeUndefined();
	expect(session.Edit("CProbe.Mode", "99")).toContain("enum");
	expect(session.Edit("CProbe.Mode", JSON.stringify("1e+30"))).toContain("set to");
	expect(row()?.Text).toBe(JSON.stringify("1e+30"));
	expect(session.Edit("CProbe.Mode", "1e+30")).toContain("set to");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props.Mode).toBe(1e30);
});

it.each(["public ", ""])("edits canonical script vector axes with access prefix %j", (access) => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "vector", name: "Vector", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Offset: { X: 1, Y: 2, Z: 3 } } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(ProjectScriptTypeBodies([{
		Name: "CProbe", File: access ? "Probe.ts" : "Probe.js", Export: "CProbe", Module: "Game",
		Text: `class CProbe {\n// @Expose\n${access}Offset = new FVec3();\n// @Expose\n${access}Planar = new FVec2();\n}`,
		VectorFields: ["Offset"],
		Vector2Fields: ["Planar"],
		VectorDefaults: [
			{ Name: "Offset", Axes: { X: 99, Y: 99, Z: 99 } },
			{ Name: "Planar", Axes: { X: 4, Y: 5 } },
		],
	}]));
	expect(session.Rows().find(row => row.Declared === "CProbe.Offset/Z"))
		.toMatchObject({ Kind: "number", Name: "Offset Z", Text: "3" });
	expect(session.Edit("CProbe.Offset/Z", "1e309")).toContain("finite");
	expect(session.Edit("CProbe.Offset/Z", "1e100")).toContain("set");
	expect(scene.Entities[0]!.Components[0]!.Props.Offset).toEqual({ X: 1, Y: 2, Z: 1e100 });
	expect(session.Undo()).toContain("undone");
	expect(scene.Entities[0]!.Components[0]!.Props.Offset).toEqual({ X: 1, Y: 2, Z: 3 });
	expect(session.Rows().filter(row => row.Declared.startsWith("CProbe.Planar/")).map(row => row.Name))
		.toEqual(["Planar X", "Planar Y"]);
	expect(session.Rows().find(row => row.Declared === "CProbe.Planar/Y")).toMatchObject({ Text: "5", Editable: true });
	expect(scene.Entities[0]!.Components[0]!.Props).not.toHaveProperty("Planar");
	expect(session.Edit("CProbe.Planar/Y", "1e309")).toContain("finite");
	expect(session.Edit("CProbe.Planar/Y", "1e100")).toContain("set");
	expect(scene.Entities[0]!.Components[0]!.Props.Planar).toEqual({ X: 4, Y: 1e100 });
	expect(session.Undo()).toContain("undone");
	expect(scene.Entities[0]!.Components[0]!.Props).not.toHaveProperty("Planar");
	expect(session.Redo()).toContain("redone");
	expect(scene.Entities[0]!.Components[0]!.Props.Planar).toEqual({ X: 4, Y: 1e100 });
	const saved = PatchMapSceneSource(JSON.stringify({
		version: 1, id: "vector", name: "Vector", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Offset: { X: 1, Y: 2, Z: 3 } } },
		] }],
	}), session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props).toEqual({
		Offset: { X: 1, Y: 2, Z: 3 },
		Planar: { X: 4, Y: 1e100 },
	});
});

it.each([
	{ X: Number.POSITIVE_INFINITY, Y: 5 },
	{ X: 4, Y: 5, Z: 9 },
])("leaves an absent script vector unchanged when its initializer is unsafe %j", (axes) => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "vector", name: "Vector", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: {} },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes(ProjectScriptTypeBodies([{
		Name: "CProbe", File: "Probe.ts", Export: "CProbe", Module: "Game",
		Text: "class CProbe {\n// @Expose\npublic Planar = new FVec2();\n}",
		Vector2Fields: ["Planar"],
		VectorDefaults: [{ Name: "Planar", Axes: axes }],
	}]));
	expect(session.Rows().find(row => row.Declared === "CProbe.Planar/Y"))
		.toMatchObject({ Text: "", Editable: false });
	expect(session.Edit("CProbe.Planar/Y", "1")).toContain("cannot be edited");
	expect(scene.Entities[0]!.Components[0]!.Props).not.toHaveProperty("Planar");
});

it("reorders a list without changing scalar types and saves the authored order", () => {
	const source = JSON.stringify({
		version: 1, id: "lists", name: "Lists", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Items: [20, "20", false] } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "CProbe", Language: "ts",
		Text: "class CProbe {\n// @Expose\npublic Items = [];\n}",
	}]);
	const current = () => session.Scene.Entities[0]!.Components[0]!.Props.Items;
	expect(session.MoveListItem("CProbe.Items/0", -1)).toContain("outside");
	expect(current()).toEqual([20, "20", false]);
	expect(session.CanUndo()).toBe(false);
	expect(session.MoveListItem("CProbe.Items/0", 1)).toContain("moved");
	expect(current()).toEqual(["20", 20, false]);
	expect(session.Undo()).toContain("undone");
	expect(current()).toEqual([20, "20", false]);
	expect(session.Redo()).toContain("redone");
	expect(current()).toEqual(["20", 20, false]);
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props.Items).toEqual(["20", 20, false]);
});

it("appends and edits explicitly typed primitive list items", () => {
	const source = JSON.stringify({
		version: 1, id: "lists", name: "Lists", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Numbers: [], Words: [], Flags: [] } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{ Name: "CProbe", Language: "ts", Text:
		"class CProbe {\n// @Expose\npublic Numbers: number[] = [];\n"
		+ "// @Expose\npublic Words: Array<string> = [];\n"
		+ "// @Expose\npublic Flags: boolean[] = [];\n}",
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	for (const field of ["Numbers", "Words", "Flags"]) {
		expect(session.Append("CProbe." + field)).toContain("extended");
	}
	expect(props()).toEqual({ Numbers: [0], Words: [""], Flags: [false] });
	expect(session.Edit("CProbe.Numbers/0", "bad")).toContain("number");
	expect(props().Numbers).toEqual([0]);
	session.Edit("CProbe.Numbers/0", "1e3");
	session.Edit("CProbe.Words/0", "true");
	session.Edit("CProbe.Flags/0", "true");
	expect(props()).toEqual({ Numbers: [1000], Words: ["true"], Flags: [true] });
	expect(session.DropItem("CProbe.Flags/0")).toContain("removed");
	expect(props().Flags).toEqual([]);
	expect(session.Undo()).toContain("undone");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props).toEqual(props());
});

it("materializes an explicitly initialized empty list only on first append", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "lists", name: "Lists", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Existing: null } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{ Name: "CProbe", Language: "ts", Text:
		"class CProbe {\n// @Expose\npublic Items: number[] = [];\n"
		+ "// @Expose\npublic Existing: number[] = [];\n"
		+ "// @Expose\npublic Computed: number[] = Build();\n}",
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().find(row => row.Declared === "CProbe.Items")).toMatchObject({ Append: true, Text: "0" });
	expect(props()).toEqual({ Existing: null });
	expect(session.Append("CProbe.Existing")).not.toMatch(/ extended$/);
	expect(session.Append("CProbe.Computed")).not.toMatch(/ extended$/);
	expect(session.CanUndo()).toBe(false);
	expect(session.Append("CProbe.Items")).toContain("extended");
	expect(props()).toEqual({ Existing: null, Items: [0] });
	expect(session.Undo()).toContain("undone");
	expect(props()).toEqual({ Existing: null });
	expect(session.Redo()).toContain("redone");
	expect(props().Items).toEqual([0]);
});

it("authors JSDoc-typed JS lists and dictionaries without writing omitted defaults", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "js-collections", name: "JS Collections", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [{ type: "CProbe", props: {} }] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{ Name: "CProbe", Language: "ts", Text: `class CProbe {
		/** @type {number[]} @Expose */
		Items = [];
		/** @type {Record<string, boolean>} */
		// @Expose
		Flags = {};
		/** @type {number[]} */
		Hidden = [];
		// @Expose
		Unrelated = [];
	}` }]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().find(row => row.Declared === "CProbe.Items")).toMatchObject({ Append: true, ListScalar: "number" });
	expect(session.Rows().find(row => row.Declared === "CProbe.Flags")).toMatchObject({ DictionaryMutable: true, DictionaryScalar: "boolean" });
	expect(session.Rows().some(row => row.Declared === "CProbe.Hidden" || row.Declared === "CProbe.Unrelated")).toBe(false);
	expect(props()).toEqual({});
	expect(session.Append("CProbe.Items")).toContain("extended");
	expect(session.AddDictionaryEntry("CProbe.Flags", "ready")).toContain("added");
	expect(session.AddDictionaryEntry("CProbe.Flags", "ready")).toContain("already");
	expect(session.Edit("CProbe.Flags/ready", "1")).toContain("boolean");
	expect(props()).toEqual({ Items: [0], Flags: { ready: false } });
	session.Undo();
	expect(props()).toEqual({ Items: [0] });
	session.Redo();
	expect(props().Flags).toEqual({ ready: false });
});

it("validates dictionary mutations before recording history and saves typed values", () => {
	const source = JSON.stringify({
		version: 1, id: "dict", name: "Dict", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Scores: { old: 4 } } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{ Name: "CProbe", Language: "ts",
		Text: "class CProbe {\n// @Expose\npublic Scores: Record<string, number> = {};\n}",
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().find(row => row.Declared === "CProbe.Scores")).toMatchObject({ DictionaryScalar: "number" });
	for (const key of ["", " old ", "__proto__", "a/b"]) {
		expect(session.AddDictionaryEntry("CProbe.Scores", key)).toContain("Invalid");
	}
	expect(session.AddDictionaryEntry("CProbe.Scores", "old")).toContain("already");
	expect(session.CanUndo()).toBe(false);
	expect(props().Scores).toEqual({ old: 4 });
	expect(session.AddDictionaryEntry("CProbe.Scores", "new")).toContain("added");
	expect(props().Scores).toEqual({ old: 4, new: 0 });
	expect(session.Edit("CProbe.Scores/new", "bad")).toContain("number");
	session.Edit("CProbe.Scores/new", "1e2");
	expect(session.RemoveDictionaryEntry("CProbe.Scores", "old")).toContain("removed");
	expect(props().Scores).toEqual({ new: 100 });
	expect(session.Undo()).toContain("undone");
	expect(props().Scores).toEqual({ old: 4, new: 100 });
	expect(session.Redo()).toContain("redone");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props.Scores).toEqual({ new: 100 });
});

it("materializes an explicitly initialized dictionary on the first valid add", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "dict", name: "Dict", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { Existing: null } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{ Name: "CProbe", Language: "ts", Text:
		"class CProbe {\n// @Expose\npublic Scores: Record<string, number> = {};\n"
		+ "// @Expose\npublic Existing: Record<string, number> = {};\n"
		+ "// @Expose\npublic Computed: Record<string, number> = Build();\n}",
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().find(row => row.Declared === "CProbe.Scores")).toMatchObject({ DictionaryMutable: true, Text: "0" });
	expect(props()).toEqual({ Existing: null });
	expect(session.AddDictionaryEntry("CProbe.Scores", "a/b")).toContain("Invalid");
	expect(session.RemoveDictionaryEntry("CProbe.Scores", "missing")).not.toMatch(/entry removed/);
	expect(session.AddDictionaryEntry("CProbe.Existing", "key")).not.toMatch(/entry added/);
	expect(session.AddDictionaryEntry("CProbe.Computed", "key")).not.toMatch(/entry added/);
	expect(session.CanUndo()).toBe(false);
	expect(session.AddDictionaryEntry("CProbe.Scores", "key")).toContain("added");
	expect(props()).toEqual({ Existing: null, Scores: { key: 0 } });
	expect(session.Undo()).toContain("undone");
	expect(props()).toEqual({ Existing: null });
	expect(session.Redo()).toContain("redone");
	expect(props().Scores).toEqual({ key: 0 });
});

it("keeps malformed nested managed collections read-only", () => {
	const settings = { Lookup: [3], Counts: "invalid", Enabled: true };
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "malformed-managed", name: "Malformed managed", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CSharpComponent", props: { Class: "Game.Probe", Fields: { Settings: settings } } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "Game.Probe", MapKey: "Game.Probe", Language: "csharp", Text: "", bCompilerComponent: true,
		Members: [{ Name: "Settings", DeclaringType: "Game.Probe", Type: "Game.Settings",
			Kind: "field", Writable: true, Exposed: true, DisplayName: null, ObjectMembers: [
				{ Name: "Lookup", Type: "Game.Lookup", Collection: { Kind: "dictionary", ElementType: "System.Int32" } },
				{ Name: "Counts", Type: "System.Int32[]", Collection: { Kind: "list", ElementType: "System.Int32" } },
				{ Name: "Enabled", Type: "System.Boolean" },
			],
		}],
	}]);
	const declared = "Game.Probe.Settings";
	const row = (suffix: string) => session.Rows().find(candidate => candidate.Declared === `${declared}/${suffix}`);
	expect(row("Lookup")).toMatchObject({ Append: false, Editable: false });
	expect(row("Lookup/0")).toMatchObject({ Editable: false });
	expect(row("Counts")).toMatchObject({ Editable: false, Text: "invalid" });
	expect(row("Enabled")).toMatchObject({ Editable: true });
	session.Append(`${declared}/Lookup`);
	session.Edit(`${declared}/Counts`, "changed");
	expect(session.CanUndo()).toBe(false);
	expect(session.Scene.Entities[0]!.Components[0]!.Props.Settings).toEqual(settings);
});

it("authors managed collections with CLR-safe scalar values", () => {
	const source = JSON.stringify({
		version: 1, id: "managed-lists", name: "Managed lists", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CSharpComponent", props: { Class: "Game.Probe", Fields: {
				Scores: {}, Flags: [], ReadOnly: ["kept"], Offset: { x: 1, Y: 2 }, Speed: 4,
				Custom: { y: 2, x: 1 }, Fallback: { X: 1, Y: 2, Note: "kept", Scores: [], Lookup: {} }, NullSettings: null,
			} } },
		] }],
	});
	const scene = ReadMapSceneSource(source);
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "Game.Probe", MapKey: "Game.Probe", Language: "csharp", Text: "", bCompilerComponent: true,
		Members: [
			{ Name: "Speed", DeclaringType: "Game.Probe", Type: "System.Int32",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Slider: { Minimum: 0, Maximum: 10, Default: 2 } },
			{ Name: "DefaultSpeed", DeclaringType: "Game.Probe", Type: "System.Int32",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Slider: { Minimum: 0, Maximum: 10, Default: 0 } },
			{ Name: "Label", DeclaringType: "Game.Probe", Type: "System.String",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null },
			{ Name: "Scores", DeclaringType: "Game.Probe", Type: "System.Collections.Generic.Dictionary`2[System.String,System.Int32]",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Collection: { Kind: "dictionary", ElementType: "System.Int32" } },
			{ Name: "Flags", DeclaringType: "Game.Probe", Type: "System.Boolean[]",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Collection: { Kind: "list", ElementType: "System.Boolean" }, CollectionDefault: [true] },
			{ Name: "Offset", DeclaringType: "Game.Probe", Type: "System.Numerics.Vector2",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null },
			{ Name: "Direction", DeclaringType: "Game.Probe", Type: "System.Numerics.Vector3",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null, VectorDefault: { X: 0, Y: 2, Z: -3.25 } },
			{ Name: "Custom", DeclaringType: "Game.Probe", Type: "Game.AxisPair",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null, DisplayHint: "Vector2" },
			...["MissingSettings", "NullSettings"].map(Name => ({
				Name, DeclaringType: "Game.Probe", Type: "Game.Settings", Kind: "field" as const,
				Writable: true, Exposed: true, DisplayName: null,
				ObjectMembers: [{ Name: "Enabled", Type: "System.Boolean" },
					{ Name: "Items", Type: "System.Int32[]", Collection: { Kind: "list" as const, ElementType: "System.Int32" as const } },
					{ Name: "Lookup", Type: "Dictionary", Collection: { Kind: "dictionary" as const, ElementType: "System.Int32" as const } }],
			})),
			{ Name: "Fallback", DeclaringType: "Game.Probe", Type: "Game.RichPair",
				ObjectMembers: [{ Name: "Note", Type: "Game.Note", EnumNames: ["kept", "other"] },
					{ Name: "Scores", Type: "System.Int32[]", Collection: { Kind: "list", ElementType: "System.Int32" } },
					{ Name: "Lookup", Type: "Dictionary", Collection: { Kind: "dictionary", ElementType: "System.Int32" } }],
				Kind: "field", Writable: true, Exposed: true, DisplayName: null, DisplayHint: "Vector2" },
			{ Name: "Defaults", DeclaringType: "Game.Probe", Type: "System.Int32[]",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Collection: { Kind: "list", ElementType: "System.Int32" }, CollectionDefault: [17, 19] },
			{ Name: "DefaultScores", DeclaringType: "Game.Probe", Type: "System.Collections.Generic.Dictionary`2[System.String,System.Int32]",
				Kind: "field", Writable: true, Exposed: true, DisplayName: null,
				Collection: { Kind: "dictionary", ElementType: "System.Int32" }, CollectionDefault: { first: 3, second: 5 } },
			{ Name: "ReadOnly", DeclaringType: "Game.Probe", Type: "System.String[]",
				Kind: "property", Writable: false, Exposed: true, DisplayName: null,
				Collection: { Kind: "list", ElementType: "System.String" } },
		],
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().filter(row => row.Declared.startsWith("Game.Probe.Custom/"))).toEqual([
		expect.objectContaining({ Declared: "Game.Probe.Custom/x", Name: "Custom X", Kind: "number", Text: "1", Editable: false }),
		expect.objectContaining({ Declared: "Game.Probe.Custom/y", Name: "Custom Y", Kind: "number", Text: "2", Editable: false }),
	]);
	expect(session.Rows().find(row => row.Declared === "Game.Probe.Fallback/Note"))
		.toMatchObject({ Text: "kept", Kind: "choice", EnumNames: ["kept", "other"] });
	expect(session.Edit("Game.Probe.Fallback/Note", "invalid")).toContain("declared enum");
	expect(session.Edit("Game.Probe.Fallback/Note", "other")).toContain("set");
	expect(props().Fallback).toEqual({ X: 1, Y: 2, Note: "other", Scores: [], Lookup: {} });
	session.Undo();
	expect(session.Append("Game.Probe.Fallback/Scores")).toContain("extended");
	expect(props().Fallback).toMatchObject({ Scores: [0] });
	expect(session.Edit("Game.Probe.Fallback/Scores/0", "1.5")).toContain("Int32");
	session.Undo();
	expect(session.AddDictionaryEntry("Game.Probe.Fallback/Lookup", "level")).toContain("added");
	expect(props().Fallback).toMatchObject({ Lookup: { level: 0 } });
	expect(session.AddDictionaryEntry("Game.Probe.Fallback/Lookup", "level")).toContain("already");
	expect(session.Edit("Game.Probe.Fallback/Lookup/level", "1.5")).toContain("Int32");
	expect(session.RemoveDictionaryEntry("Game.Probe.Fallback/Lookup", "level")).toContain("removed");
	session.Undo();
	session.Undo();
	for (const [field, original] of [["MissingSettings", undefined], ["NullSettings", null]] as const) {
		const declared = "Game.Probe." + field;
		expect(session.Rows().find(row => row.Declared === declared)).toMatchObject({ CreateObject: true });
		expect(session.Edit(declared, "[]")).toContain("Create");
		expect(session.Edit(declared, "{}")).toContain("set");
		expect(props()[field]).toEqual({});
		for (const [name, kind, json, wrong] of [["Items", "list", "[]", "{}"], ["Lookup", "dictionary", "{}", "[]"]] as const) {
			const path = declared + "/" + name;
			expect(session.Rows().find(row => row.Declared === path)).toMatchObject({ CreateCollection: kind });
			expect(session.Edit(path, wrong)).toContain("Create");
			expect(props()[field]).toEqual({});
			expect(session.Edit(path, json)).toContain("set");
			expect(props()[field]).toEqual({ [name]: JSON.parse(json) });
			session.Undo();
		}
		expect(session.Rows().find(row => row.Declared === declared + "/Enabled")).toMatchObject({ Kind: "choice", Editable: true });
		expect(session.Edit(declared + "/Enabled", "invalid")).toContain("boolean");
		expect(props()[field]).toEqual({});
		expect(session.Edit(declared + "/Enabled", "true")).toContain("set");
		expect(props()[field]).toEqual({ Enabled: true });
		session.Undo();
		expect(props()[field]).toEqual({});
		session.Undo();
		expect(props()[field]).toBe(original);
		expect(Object.hasOwn(props(), field)).toBe(original === null);
	}
	expect(session.Edit("Game.Probe.Custom/x", "9")).toContain("cannot be edited");
	expect(session.Rows().find(row => row.Declared === "Game.Probe.Speed")).toMatchObject({
		Kind: "number", Text: "4", Slider: { Minimum: 0, Maximum: 10 },
	});
	expect(session.Edit("Game.Probe.Speed", "11")).toContain("between");
	expect(session.Edit("Game.Probe.Speed", "4.5")).toContain("Int32");
	expect(props().Speed).toBe(4);
	expect(session.CanUndo()).toBe(false);
	expect(session.Edit("Game.Probe.Speed", "10")).toContain("set");
	expect(props().Speed).toBe(10);
	expect(session.Undo()).toContain("undone");
	expect(session.Rows().find(row => row.Declared === "Game.Probe.DefaultSpeed"))
		.toMatchObject({ Kind: "number", Text: "0" });
	expect(Object.hasOwn(props(), "DefaultSpeed")).toBe(false);
	expect(session.Edit("Game.Probe.DefaultSpeed", "3")).toContain("set");
	expect(props().DefaultSpeed).toBe(3);
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "DefaultSpeed")).toBe(false);
	expect(session.Rows().find(row => row.Declared === "Game.Probe.Offset/x")).toMatchObject({
		Name: "Offset X", Kind: "number", Text: "1",
	});
	expect(session.Rows().find(row => row.Declared === "Game.Probe.Direction/Z")).toMatchObject({
		Kind: "number", Text: "-3.25", Editable: true,
	});
	expect(session.Edit("Game.Probe.Direction/Z", "1e100")).toContain("finite");
	expect(Object.hasOwn(props(), "Direction")).toBe(false);
	expect(session.Edit("Game.Probe.Direction/Z", "7")).toContain("set");
	expect(props().Direction).toEqual({ X: 0, Y: 2, Z: 7 });
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "Direction")).toBe(false);
	expect(session.Edit("Game.Probe.Offset/x", "1e100")).toContain("finite");
	expect(session.Edit("Game.Probe.Offset/x", "1.25e1")).toContain("set");
	expect(props().Offset).toEqual({ x: 12.5, Y: 2 });
	expect(session.Undo()).toContain("undone");
	expect(session.Rows().find(row => row.Declared === "Game.Probe.Defaults/0")).toMatchObject({
		Text: "17", Editable: true,
	});
	expect(session.Rows().some(row => row.Declared === "Game.Probe.Flags/0")).toBe(false);
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.Edit("Game.Probe.Defaults/0", "1.5")).toContain("Int32");
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.Edit("Game.Probe.Defaults/0", "23")).toContain("set");
	expect(props().Defaults).toEqual([23, 19]);
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.Append("Game.Probe.Defaults")).toContain("extended");
	expect(props().Defaults).toEqual([17, 19, 19]);
	expect(session.Undo()).toContain("undone");
	expect(session.MoveListItem("Game.Probe.Defaults/0", -1)).toContain("outside");
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.MoveListItem("Game.Probe.Defaults/0", 1)).toContain("moved");
	expect(props().Defaults).toEqual([19, 17]);
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.DropItem("Game.Probe.Defaults/0")).toContain("removed");
	expect(props().Defaults).toEqual([19]);
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "Defaults")).toBe(false);
	expect(session.AddDictionaryEntry("Game.Probe.DefaultScores", "first")).toContain("already exists");
	expect(Object.hasOwn(props(), "DefaultScores")).toBe(false);
	expect(session.AddDictionaryEntry("Game.Probe.DefaultScores", "third")).toContain("added");
	expect(props().DefaultScores).toEqual({ first: 3, second: 5, third: 0 });
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "DefaultScores")).toBe(false);
	expect(session.RemoveDictionaryEntry("Game.Probe.DefaultScores", "first")).toContain("removed");
	expect(props().DefaultScores).toEqual({ second: 5 });
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "DefaultScores")).toBe(false);
	expect(session.Edit("Game.Probe.DefaultScores/first", "7")).toContain("set");
	expect(props().DefaultScores).toEqual({ first: 7, second: 5 });
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "DefaultScores")).toBe(false);
	expect(session.Rows().filter(row => row.LiveField).map(row => row.LiveField)).toEqual([
		{ componentName: "Game.Probe", field: "Speed", label: "Speed", managed: true },
		{ componentName: "Game.Probe", field: "DefaultSpeed", label: "DefaultSpeed", managed: true },
		{ componentName: "Game.Probe", field: "Label", label: "Label", managed: true },
		{ componentName: "Game.Probe", field: "Scores", label: "Scores", managed: true },
		{ componentName: "Game.Probe", field: "Flags", label: "Flags", managed: true },
		{ componentName: "Game.Probe", field: "Offset", label: "Offset", managed: true },
		{ componentName: "Game.Probe", field: "Direction", label: "Direction", managed: true },
		{ componentName: "Game.Probe", field: "MissingSettings", label: "MissingSettings", managed: true },
		{ componentName: "Game.Probe", field: "NullSettings", label: "NullSettings", managed: true },
		{ componentName: "Game.Probe", field: "Fallback", label: "Fallback", managed: true },
		{ componentName: "Game.Probe", field: "Defaults", label: "Defaults", managed: true },
		{ componentName: "Game.Probe", field: "DefaultScores", label: "DefaultScores", managed: true },
	]);
	expect(session.AddDictionaryEntry("Game.Probe.Scores", "level")).toContain("added");
	expect(session.Append("Game.Probe.Flags")).toContain("extended");
	expect(props()).toEqual({ Scores: { level: 0 }, Flags: [false], ReadOnly: ["kept"], Offset: { x: 1, Y: 2 },
		Speed: 4, Custom: { y: 2, x: 1 }, Fallback: { X: 1, Y: 2, Note: "kept", Scores: [], Lookup: {} }, NullSettings: null });
	for (const text of ["0.5", "2147483648", "-2147483649"]) {
		expect(session.Edit("Game.Probe.Scores/level", text)).toContain("Int32");
	}
	expect(session.Edit("Game.Probe.ReadOnly/0", "replace")).toContain("cannot be edited");
	expect(props().Scores).toEqual({ level: 0 });
	session.Edit("Game.Probe.Scores/level", "-2147483648");
	session.Edit("Game.Probe.Flags/0", "true");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if (!("Text" in saved)) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[0]!.Components[0]!.Props).toEqual({
		Scores: { level: -2147483648 }, Flags: [true], ReadOnly: ["kept"], Offset: { x: 1, Y: 2 }, Speed: 4,
		Custom: { y: 2, x: 1 }, Fallback: { X: 1, Y: 2, Note: "kept", Scores: [], Lookup: {} }, NullSettings: null,
	});
});

it("uses script slider bounds and a display hint without writing an absent default", () => {
	const scene = ReadMapSceneSource(JSON.stringify({
		version: 1, id: "script-presentation", name: "Presentation", description: "",
		entities: [{ localEntityId: "probe", name: "Probe", components: [
			{ type: "CProbe", props: { outside: 11, custom: { Y: 2, X: 1 } } },
		] }],
	}));
	if ("Error" in scene) throw new Error(scene.Error);
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([{
		Name: "CProbe", Language: "ts", bCompilerComponent: true, Text: [
			"class CProbe {",
			"public speed = 4;",
			"public outside = 0;",
			"public custom = { X: 0, Y: 0 };",
			"}",
		].join("\n"),
		ExposedFields: [
			{ Name: "speed", Slider: { Minimum: 0, Maximum: 10 } },
			{ Name: "outside", Slider: { Minimum: 0, Maximum: 10 } },
			{ Name: "custom", DisplayHint: "Vector2" },
		],
	}]);
	const props = () => session.Scene.Entities[0]!.Components[0]!.Props;
	expect(session.Rows().find(row => row.Declared === "CProbe.speed")).toMatchObject({
		Kind: "number", Text: "4", Editable: true, Slider: { Minimum: 0, Maximum: 10, Type: "System.Double" },
	});
	expect(Object.hasOwn(props(), "speed")).toBe(false);
	expect(session.Edit("CProbe.speed", "11")).toContain("between");
	expect(Object.hasOwn(props(), "speed")).toBe(false);
	expect(session.Edit("CProbe.speed", "9")).toContain("set");
	expect(props().speed).toBe(9);
	expect(session.Undo()).toContain("undone");
	expect(Object.hasOwn(props(), "speed")).toBe(false);
	expect(session.Edit("CProbe.outside", "12")).toContain("between");
	expect(props().outside).toBe(11);
	expect(session.Edit("CProbe.outside", "1")).toContain("set");
	expect(props().outside).toBe(1);
	expect(session.Rows().filter(row => row.Declared.startsWith("CProbe.custom/"))).toEqual([
		expect.objectContaining({ Declared: "CProbe.custom/X", Name: "custom X", Text: "1", Editable: false }),
		expect.objectContaining({ Declared: "CProbe.custom/Y", Name: "custom Y", Text: "2", Editable: false }),
	]);
	expect(session.Edit("CProbe.custom/X", "9")).toContain("cannot be edited");
	expect(props().custom).toEqual({ Y: 2, X: 1 });
});
