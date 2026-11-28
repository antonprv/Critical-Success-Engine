// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CopyValue, FieldsFromCSharp, FieldsFromTypeScript } from "../../../Modules/Inspector/Source/Expose";
import { ClassifyProject, DocumentWidgets, ProjectDescriptorPath, SceneEntities, SceneOutline, TypeBodies } from "../ProjectServe";
import { AddComponent, ComponentCatalog } from "../../../Modules/SceneEdit/Source/Components";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ReadScene, WriteScene } from "../../../Modules/SceneEdit/Source/SceneText";

const typescript = `
class Lamp {
  entity: Entity
  static Count = 1
  #secret = 1
  public Awake() {}
  @Expose
  public Power = 1
  @ExposeAs("Lamp color")
  public Color = { r: 1 }
  private note = "hidden"
  public Untouched = 0
  public Entity = 1
}
`;

const csharp = `
class Lamp : Component {
  public void Awake() {}
  [Expose]
  public float Power = 1;
  [ExposeAs("Lamp color")]
  public string Color = "";
  private string note = "";
  public int Untouched = 0;
}
`;

describe("expose fixtures", () => {
	it("keeps fields opted in through attributes", () => {
		expect(FieldsFromTypeScript(typescript).Fields).toEqual([
			{ Name: "Power", Declared: "Power", Editable: true },
			{ Name: "Lamp color", Declared: "Color", Editable: true },
		]);
		expect(FieldsFromCSharp(csharp).Fields).toEqual([
			{ Name: "Power", Declared: "Power", Editable: true },
			{ Name: "Lamp color", Declared: "Color", Editable: true },
		]);
	});

	it("copies nested values and stops on a cycle", () => {
		expect(CopyValue({ Color: { r: 1 }, Tags: ["a"] }).Value).toEqual({ Color: { r: 1 }, Tags: ["a"] });
		const loop: { Self?: unknown; } = {};
		loop.Self = loop;
		expect(CopyValue(loop).Problem).toEqual({ Field: "Self", Message: "This value refers to itself." });
		expect(CopyValue(Symbol("x")).Problem?.Message).toBe("This value cannot be stored.");
		const root: unknown[] = [];
		root.push(root);
		expect(CopyValue(root).Problem?.Field).toBe("[0]");
	});
});

describe("component catalog", () => {
	it("adds a component subclass and refuses a class that is not one", () => {
		const catalog = ComponentCatalog(
			"class MeshRenderer extends Component {}\nclass Helper {}",
			"class Lamp : Component {}",
		);
		expect(catalog).toEqual([
			{ Name: "MeshRenderer", Language: "ts" },
			{ Name: "Lamp", Language: "csharp" },
		]);
		const entity = { Name: "Prop", Components: [] };
		expect(AddComponent(entity, catalog, "Lamp").Entity?.Components).toEqual([
			{ Kind: "csharp", Type: "Lamp", Props: {} },
		]);
		expect(AddComponent(entity, catalog, "Helper").Error).toContain("does not inherit");
	});
});

describe("editor session", () => {
	it("keeps world pose on reparent, inherits parent rotation, and supports undo", () => {
		const session = new CSSceneEditorSession({ Entities: [
			{ Name: "Parent", Position: [5, 0, 0], Components: [] },
			{ Name: "Child", Position: [7, 0, 0], Components: [] },
		] });
		const child = () => session.Marks().find((mark) => mark.Name === "Child")!;
		expect(session.Reparent("Child", "Parent")).toBe("Child parented to Parent");
		expect(child()).toMatchObject({ X: 7, Y: 0, Z: 0 });
		expect(session.Reparent("Parent", "Child")).toContain("descendants");
		session.Select("Parent");
		session.Edit("Transform.Rotation/2", "90");
		expect(child().X).toBeCloseTo(5);
		expect(child().Z).toBeCloseTo(-2);
		session.Undo();
		expect(child().X).toBeCloseTo(7);
		session.Undo();
		expect(session.Hierarchy()[1]).toEqual({ Name: "Child" });
		session.Redo();
		expect(session.Hierarchy()[1]).toEqual({ Name: "Child", Parent: "Parent" });
		expect(session.Reparent("Child", "")).toBe("Child moved to scene root");
		expect(child().X).toBeCloseTo(7);
	});

	it("selects an entity, edits a public field, and refuses a private one", () => {
		const session = new CSSceneEditorSession();
		expect(session.Names()).toEqual(["Lamp", "Camera"]);
		expect(session.Select("missing")).toBe(false);
		expect(session.Select("Camera")).toBe(true);
		expect(session.Edit("FixedCamera.Fov", "40")).toBe("Fov set to 40");
		expect(session.Edit("FixedCamera.Fov", "{")).toContain("needs a number");
		expect(session.Edit("No.Field", "1")).toBe("That field is not on this entity.");
		session.Select("Lamp");
		expect(session.Edit("MeshRenderer.note", "x")).toContain("not on this entity");
		expect(session.Edit("MeshRenderer.Power", "true")).toContain("set to true");
		expect(session.Edit("MeshRenderer.Power", "{\"a\":1}")).toContain("set to");
		expect(session.Edit("MeshRenderer.Color/r", "0")).toBe("Color.r set to 0");
		expect(session.Edit("MeshRenderer.Tags/0", "coin")).toBe("Tags[0] set to coin");
		expect(session.Rows().find((row) => row.Declared === "MeshRenderer.Tags")?.Append).toBe(true);
		expect(session.Append("MeshRenderer.Tags")).toBe("Tags extended");
		expect(session.Scene.Entities[0]?.Components[0]?.Props["Tags"]).toEqual(["coin", "coin"]);
		expect(session.Append("Entity.Name")).toBe("Name is visible and cannot be extended.");
		expect(session.DropItem("MeshRenderer.Tags/1")).toBe("Tags[1] removed");
		expect(session.Scene.Entities[0]?.Components[0]?.Props["Tags"]).toEqual(["coin"]);
		expect(session.Undo()).toBe("Tags[1] undone");
		expect(session.Undo()).toBe("Tags undone");
		expect(session.DropItem("MeshRenderer.note")).toBe("That list is not on this entity.");
		expect(new CSSceneEditorSession("Helper()").Append("MeshRenderer.Tags")).toBe("Select an entity first.");
		expect(session.Add("Helper")).toContain("does not inherit");
		expect(session.Add("FixedCamera")).toBe("FixedCamera added");
		const lamp = session.Scene.Entities.find((entity) => entity.Name === "Lamp");
		expect(session.Undo()).toBe("FixedCamera undone");
		expect(lamp?.Components.some((component) => component.Type === "FixedCamera")).toBe(false);
		expect(session.Redo()).toBe("FixedCamera redone");
		expect(lamp?.Components.some((component) => component.Type === "FixedCamera")).toBe(true);
		expect(session.Rows().find((row) => row.Declared === "FixedCamera" && row.Removable)?.Text).toBe("comp");
		expect(session.Remove("FixedCamera")).toBe("FixedCamera removed");
		expect(lamp?.Components.some((component) => component.Type === "FixedCamera")).toBe(false);
		expect(session.Undo()).toBe("FixedCamera undone");
		expect(lamp?.Components.some((component) => component.Type === "FixedCamera")).toBe(true);
		expect(session.Redo()).toBe("FixedCamera redone");
		expect(lamp?.Components.some((component) => component.Type === "FixedCamera")).toBe(false);
		expect(session.Remove("Missing")).toBe("That component is not on this entity.");
		expect(session.Write()).toContain("Lamp");
		const loop: { Self?: unknown; } = {};
		loop.Self = loop;
		session.Scene.Entities[0]!.Components[0]!.Props["Color"] = loop as never;
		expect(session.Rows().find((row) => row.Name === "Color")?.Text).toContain("itself");
		const empty = new CSSceneEditorSession("Helper()");
		expect(empty.Rows()).toEqual([]);
		expect(empty.Add("MeshRenderer")).toBe("Select an entity first.");
		expect(empty.Remove("MeshRenderer")).toBe("Select an entity first.");
		expect(empty.Edit("MeshRenderer.Power", "1")).toBe("That field is not on this entity.");
		expect(ClassifyProject(["Content/A.mesh", "Source/A.ts", "readme.md"], "CH").Content).toEqual(["Content/A.mesh"]);
		expect(ClassifyProject(["Content/A.mesh", "Source/A.ts", "readme.md"], "CH").Source).toEqual(["Source/A.ts"]);
		expect(ProjectDescriptorPath(["nested/wrong.cseproject", "right.cseproject"])).toBe("right.cseproject");
		expect(ProjectDescriptorPath(["one.cseproject", "two.cseproject"])).toBeNull();
		expect(ProjectDescriptorPath(["one.cseproject", "two.cseproject"], "two.cseproject")).toBe("two.cseproject");
		expect(ProjectDescriptorPath(["one.cseproject"], "../one.cseproject")).toBeNull();
		expect(ProjectDescriptorPath(["nested\\wrong.cseproject"])).toBeNull();
		expect(SceneEntities("Ent(\"Lift\", [])\nStaticBox(\"Floor\", [1])\nEnt(`Coin ${index}`, [])")).toEqual(["Lift", "Floor"]);
		expect(SceneOutline("Ent(\"Lift\", [Comp(MeshRenderer, { a: 1 }), CSharp(\"StreakTracker\", { s: 3 })])")).toEqual([{
			Name: "Lift",
			Components: [
				{ Kind: "comp", Type: "MeshRenderer", Props: { a: 1 } },
				{ Kind: "csharp", Type: "StreakTracker", Props: { s: 3 } },
			],
		}]);
		expect(SceneOutline("Ent(\"Lift\", [Comp(PlatformMover, { Axis: [0, 1, 0], Distance: 1.5, Mesh: MeshForShape(LiftShape) })])")[0]?.Components[0]?.Props).toEqual({
			Axis: [0, 1, 0],
			Distance: 1.5,
		});
		expect(SceneOutline("Ent(\"Lift\", [], { position: [2, 1.6, -9] })")[0]?.Position).toEqual([2, 1.6, -9]);
		expect(SceneOutline("StaticBox(\"Floor\", [26, 1, 26], [0, -0.5, 0], [1, 1, 1])")[0]).toMatchObject({
			Position: [0, -0.5, 0],
			Size: [26, 1, 26],
			Color: [1, 1, 1],
		});
		expect(SceneOutline("const CoinPositions: Vec3Tuple[] = [\n[-9, 1, 9], [9, 1, 9],\n];").map((entity) => entity.Name)).toEqual(["Coin 1", "Coin 2"]);
		expect(DocumentWidgets("{\"Name\":\"Hud\",\"Root\":{\"Children\":[{\"Name\":\"Menu\"}]}}")).toEqual({ Title: "Hud", Widgets: ["Menu"] });
		expect(DocumentWidgets("not json")).toBeNull();
		expect(TypeBodies("class Lamp : Component {\n  [Expose]\n  public int Power = 1;\n}\nclass Other {}", "csharp")[0]?.Name).toBe("Lamp");
	});
});

describe("inspector history", () => {
	it("undoes a nested field and a later move in that order", () => {
		const session = new CSSceneEditorSession();
		session.Select("Camera");
		expect(session.Edit("FixedCamera.Fov", "60")).toBe("Fov set to 60");
		expect(session.CanUndo()).toBe(false);
		expect(session.Edit("FixedCamera.Fov", "40")).toBe("Fov set to 40");
		session.Select("Lamp");
		expect(session.Edit("MeshRenderer.Color/r", "0")).toBe("Color.r set to 0");
		expect(session.Move("Lamp", 2, 0)).toBe("Lamp moved");
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Marks().find((mark) => mark.Name === "Lamp")).toMatchObject({ X: 0, Z: 0 });
		expect(session.Undo()).toBe("Color.r undone");
		expect(session.Rows().find((row) => row.Declared === "MeshRenderer.Color/r")?.Text).toBe("1");
		expect(session.Undo()).toBe("Fov undone");
		expect(session.Rows().find((row) => row.Declared === "FixedCamera.Fov")?.Text).toBe("60");
		expect(session.Redo()).toBe("Fov redone");
		expect(session.Redo()).toBe("Color.r redone");
		expect(session.Redo()).toBe("Lamp redone");
		expect(session.Redo()).toBe("Nothing to redo.");
		expect(session.Write()).toContain("40");
		session.Scene.Entities.splice(0, session.Scene.Entities.length);
		expect(session.Undo()).toBe("Nothing to undo.");
		const dropped = new CSSceneEditorSession();
		dropped.Select("Camera");
		dropped.Edit("FixedCamera.Fov", "40");
		dropped.Scene.Entities[1]!.Components.splice(0, 1);
		expect(dropped.Undo()).toBe("Nothing to undo.");
		const parked = new CSSceneEditorSession();
		parked.Move("Lamp", 3, 1);
		delete parked.Scene.Entities[0]!.Position;
		expect(parked.Undo()).toBe("Nothing to undo.");
	});

	it("edits Position axes from the inspector and undoes the triple", () => {
		const session = new CSSceneEditorSession();
		session.Select("Lamp");
		expect(session.Rows().find((row) => row.Declared === "Transform.Position/2")?.Editable).toBe(true);
		expect(session.Edit("Transform.Position/2", "1")).toBe("Position.z set to 1");
		expect(session.CanUndo()).toBe(false);
		expect(session.Edit("Transform.Position/2", "3.5")).toBe("Position.z set to 3.5");
		expect(session.Edit("Transform.Position/0", "abc")).toContain("needs a number");
		expect(session.Edit("Transform.Position/1", "4")).toBe("Position.y set to 4");
		expect(session.Marks().find((mark) => mark.Name === "Lamp")).toMatchObject({ X: 0, Z: -4 });
		expect(session.Scene.Entities[0]?.Position).toEqual([0, 3.5, -4]);
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Scene.Entities[0]?.Position).toEqual([0, 3.5, 0]);
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Scene.Entities[0]?.Position).toEqual([0, 1, 0]);
		expect(session.Redo()).toBe("Lamp redone");
		expect(session.Scene.Entities[0]?.Position).toEqual([0, 3.5, 0]);
		const cleared = new CSSceneEditorSession();
		cleared.Select("Lamp");
		cleared.Edit("Transform.Position/0", "5");
		delete cleared.Scene.Entities[0]!.Position;
		expect(cleared.Undo()).toBe("Nothing to undo.");
	});

	it("renames the selected entity and undoes the name", () => {
		const session = new CSSceneEditorSession();
		session.Select("Lamp");
		expect(session.Edit("Entity.Name", "Lamp")).toBe("Name set to Lamp");
		expect(session.CanUndo()).toBe(false);
		expect(session.Edit("Entity.Name", "   ")).toBe("Name needs text.");
		expect(session.Edit("Entity.Name", "Camera")).toBe("That name is already used.");
		expect(session.Edit("Entity.Name", "Torch")).toBe("Name set to Torch");
		expect(session.Selected).toBe("Torch");
		expect(session.Names()).toEqual(["Torch", "Camera"]);
		expect(session.Write()).toContain("Torch");
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Selected).toBe("Lamp");
		expect(session.Names()).toEqual(["Lamp", "Camera"]);
		expect(session.Redo()).toBe("Torch redone");
		expect(session.Selected).toBe("Torch");
		session.Scene.Entities.splice(0, session.Scene.Entities.length);
		expect(session.Undo()).toBe("Nothing to undo.");
		expect(new CSSceneEditorSession("Helper()").Rename("X")).toBe("Select an entity first.");
	});

	it("deletes the selected entity and undoes the removal", () => {
		const session = new CSSceneEditorSession();
		session.Select("Lamp");
		expect(session.Delete()).toBe("Lamp deleted");
		expect(session.Names()).toEqual(["Camera"]);
		expect(session.Selected).toBe("Camera");
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Names()).toEqual(["Lamp", "Camera"]);
		expect(session.Selected).toBe("Lamp");
		expect(session.Redo()).toBe("Lamp redone");
		expect(session.Names()).toEqual(["Camera"]);
		expect(session.Delete()).toBe("Camera deleted");
		expect(session.Names()).toEqual([]);
		expect(session.Selected).toBe("");
		expect(session.Delete()).toBe("Select an entity first.");
		expect(session.Undo()).toBe("Camera undone");
		expect(new CSSceneEditorSession("Helper()").Delete()).toBe("Select an entity first.");
		expect(new CSSceneEditorSession("Helper()").Duplicate()).toBe("Select an entity first.");
	});

	it("duplicates the selected entity under the next free name", () => {
		const session = new CSSceneEditorSession();
		session.Select("Lamp");
		expect(session.Duplicate()).toBe("Lamp 2 duplicated");
		expect(session.Selected).toBe("Lamp 2");
		expect(session.Names()).toEqual(["Lamp", "Lamp 2", "Camera"]);
		expect(session.Scene.Entities[1]?.Position).toEqual([1, 1, 0]);
		expect(session.Scene.Entities[1]?.Components.map((component) => component.Type)).toEqual(
			session.Scene.Entities[0]?.Components.map((component) => component.Type),
		);
		expect(session.Duplicate()).toBe("Lamp 3 duplicated");
		expect(session.Undo()).toBe("Lamp 3 undone");
		expect(session.Names()).toEqual(["Lamp", "Lamp 2", "Camera"]);
		expect(session.Redo()).toBe("Lamp 3 redone");
		session.Scene.Entities.splice(2, 1);
		expect(session.Undo()).toBe("Nothing to undo.");
		session.Select("Lamp");
		session.Duplicate();
		session.Scene.Entities.splice(0, 1);
		expect(session.Undo()).toBe("Lamp 3 undone");
		expect(session.Selected).toBe("Lamp 2");
		session.Select("Camera");
		expect(session.Reorder(1)).toBe("Camera stayed");
		expect(session.Reorder(-1)).toContain("moved in the list");
		expect(session.Names()[0]).toBe("Camera");
		expect(session.Undo()).toBe("Camera undone");
		expect(session.Names()).toEqual(["Lamp 2", "Camera"]);
		expect(session.Redo()).toBe("Camera redone");
		session.Scene.Entities.splice(0, 1);
		expect(session.Undo()).toBe("Nothing to undo.");
		expect(new CSSceneEditorSession("Helper()").Reorder(-1)).toBe("Select an entity first.");
		const plain = new CSSceneEditorSession("Ent(\"Marker\", [])");
		plain.Select("Marker");
		expect(plain.Duplicate()).toBe("Marker 2 duplicated");
		expect(plain.Scene.Entities[1]?.Position).toBeUndefined();
		expect(plain.Copy()).toBe("Marker 2 copied");
		plain.Select("Marker");
		expect(plain.Paste()).toBe("Marker 3 pasted");
		expect(plain.Names()).toEqual(["Marker", "Marker 3", "Marker 2"]);
		expect(plain.Undo()).toBe("Marker 3 undone");
		expect(plain.Selected).toBe("Marker");
		expect(plain.Cut()).toBe("Marker cut");
		expect(plain.Names()).toEqual(["Marker 2"]);
		expect(plain.Paste()).toBe("Marker pasted");
		expect(plain.Names()).toEqual(["Marker 2", "Marker"]);
		expect(plain.Undo()).toBe("Marker undone");
		expect(plain.Undo()).toBe("Marker undone");
		expect(plain.Names()).toEqual(["Marker", "Marker 2"]);
		expect(plain.Copy()).toBe("Marker copied");
		expect(plain.Paste()).toBe("Marker 3 pasted");
		expect(new CSSceneEditorSession("Helper()").Copy()).toBe("Select an entity first.");
		expect(new CSSceneEditorSession("Helper()").Cut()).toBe("Select an entity first.");
		expect(new CSSceneEditorSession("Helper()").Paste()).toBe("Copy an entity first.");
	});

	it("adds an empty entity and undoes it", () => {
		const session = new CSSceneEditorSession();
		expect(session.Create()).toBe("Entity added");
		expect(session.Selected).toBe("Entity");
		expect(session.Scene.Entities.at(-1)?.Position).toEqual([2, 0, 0]);
		expect(session.Scene.Entities.at(-1)?.Components).toEqual([]);
		expect(session.Create()).toBe("Entity 2 added");
		expect(session.Scene.Entities.at(-1)?.Position).toEqual([3, 0, 0]);
		expect(session.Undo()).toBe("Entity 2 undone");
		expect(session.Selected).toBe("Entity");
		expect(session.Names()).not.toContain("Entity 2");
		expect(session.Redo()).toBe("Entity 2 redone");
		expect(session.Selected).toBe("Entity 2");
		const bare = new CSSceneEditorSession("Helper()");
		expect(bare.Create()).toBe("Entity added");
		expect(bare.Scene.Entities[0]?.Position).toEqual([0, 0, 0]);
		expect(bare.Undo()).toBe("Entity undone");
		expect(bare.Selected).toBe("");
	});

	it("edits a boolean field", () => {
		const session = new CSSceneEditorSession(
			`Ent("Lamp", [Comp("MeshRenderer", {"On":true,"Flags":[false]})])`,
			"class MeshRenderer extends Component {\n  @Expose\n  public On = true\n  @Expose\n  public Flags = [false]\n}",
			"",
		);
		expect(session.Rows().find((row) => row.Declared === "MeshRenderer.On")).toMatchObject({ Kind: "bool", Text: "true", Editable: true });
		expect(session.Rows().find((row) => row.Declared === "MeshRenderer.Flags/0")).toMatchObject({ Kind: "bool", Text: "false" });
		expect(session.Edit("MeshRenderer.On", "false")).toBe("On set to false");
		expect(session.Scene.Entities[0]?.Components[0]?.Props["On"]).toBe(false);
		expect(session.Undo()).toBe("On undone");
		expect(session.Scene.Entities[0]?.Components[0]?.Props["On"]).toBe(true);
	});
});

describe("scene fixture text", () => {
	it("round-trips Ent, Comp and CSharp, and refuses an unknown call", () => {
		const scene = {
			Entities: [{
				Name: "Lamp",
				Position: [0, 1, 2] as [number, number, number],
				Components: [
					{ Kind: "comp" as const, Type: "MeshRenderer", Props: { Color: [1, 0, 0] } },
					{ Kind: "csharp" as const, Type: "Game.Lamp", Props: { Power: 2 } },
				],
			}],
		};
		expect(ReadScene(WriteScene(scene)).Scene).toEqual(scene);
		expect(ReadScene("Ent(\"Bare\", [])").Scene?.Entities[0]?.Name).toBe("Bare");
		const sized = ReadScene("Ent(\"Floor\", [], { position: [0, -0.5, 0], size: [26, 1, 26], color: [1, 1, 1] })");
		expect(sized.Scene?.Entities[0]).toMatchObject({ Size: [26, 1, 26], Color: [1, 1, 1] });
		expect(new CSSceneEditorSession(WriteScene(sized.Scene!)).Marks()[0]).toMatchObject({ Size: [26, 1, 26], Color: [1, 1, 1] });
		expect(ReadScene("Helper()").Error).toBe("No Ent call was found.");
		expect(ReadScene("Ent(\"Lamp\", []) Other()").Error).toContain("does not rewrite");
		expect(ReadScene("Ent(\"Lamp\"").Error).toBe("An Ent call is not closed.");
	});
});
