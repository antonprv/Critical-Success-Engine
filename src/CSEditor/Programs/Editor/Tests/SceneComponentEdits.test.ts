// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import type { FInspectorRow } from "../../../Modules/SceneEdit/Source/InspectorRows";
import { CSSceneComponentEdits } from "../../../Modules/SceneEdit/Source/SceneComponentEdits";
import { CSSceneHistory } from "../../../Modules/SceneEdit/Source/SceneHistory";
import type { FTextEntity } from "../../../Modules/SceneEdit/Source/SceneText";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";

it("preserves redo on unchanged and rejected component edits", () => {
	const session = new CSSceneEditorSession();
	expect(session.Edit("MeshRenderer.Power", "4")).toBe("Power set to 4");
	expect(session.Undo()).toBe("Power undone");

	expect(session.Edit("MeshRenderer.Power", "1")).toBe("Power set to 1");
	expect(session.Edit("MeshRenderer.Power", "{")).toBe("Power needs a number or text.");
	expect(session.DropItem("MeshRenderer.Tags/no")).toBe("That list is not on this entity.");
	expect(session.CanRedo()).toBe(true);
	expect(session.Redo()).toBe("Power redone");
});

it("replays an append to an empty component list", () => {
	const session = new CSSceneEditorSession();
	expect(session.DropItem("MeshRenderer.Tags/0")).toContain(" removed");
	expect(session.Append("MeshRenderer.Tags")).toBe("Tags extended");
	expect(session.Write()).toContain('"Tags":[""]');
	expect(session.Undo()).toBe("Tags undone");
	expect(session.Write()).toContain('"Tags":[]');
	expect(session.Redo()).toBe("Tags redone");
	expect(session.Write()).toContain('"Tags":[""]');
});

it("edits nested lists reached through both object properties and array indices", () => {
	const session = new CSSceneEditorSession(
		'Ent("Lamp", [Comp("MeshRenderer", {"Tags":{"nested":[["lamp"]]}})])',
	);
	expect(session.Append("MeshRenderer.Tags/nested/0")).toContain("extended");
	expect(session.Edit("MeshRenderer.Tags/nested/0/1", "false")).toContain("set to false");
	expect(session.DropItem("MeshRenderer.Tags/nested/0/0")).toContain("removed");
	expect(session.Write()).toContain('"nested":[[false]]');
	session.Undo();
	session.Undo();
	session.Undo();
	expect(session.Write()).toContain('"nested":[["lamp"]]');
	session.Redo();
	session.Redo();
	session.Redo();
	expect(session.Write()).toContain('"nested":[[false]]');
});

it("rejects stale or read-only rows without recording a change", () => {
	const entity: FTextEntity = {
		Name: "Lamp",
		Components: [{ Type: "MeshRenderer", Kind: "comp", Props: { Tags: ["lamp"], Empty: null } }],
	};
	const rows: FInspectorRow[] = [];
	const history = new CSSceneHistory(() => true);
	const edits = new CSSceneComponentEdits({ Entities: [entity] }, () => entity, () => rows, history);
	const addRow = (declared: string, permissions: Pick<FInspectorRow, "Append" | "Drop"> = {}) => {
		rows.push({ Name: "List", Declared: declared, Editable: false, Text: "", ...permissions });
	};

	addRow("MeshRenderer.Tags");
	addRow("MeshRenderer.Tags/0");
	addRow("MeshRenderer.Tags/9", { Drop: true });
	addRow("MeshRenderer.Empty/nested", { Append: true });
	addRow("MeshRenderer.Empty", { Append: true });
	addRow("Removed.Tags", { Append: true });
	addRow("Malformed", { Append: true });
	expect(edits.Append("MissingRow.Tags")).toBe("That list is not on this entity.");
	expect(edits.Append("MeshRenderer.Tags")).toBe("List is visible and cannot be extended.");
	expect(edits.DropItem("MeshRenderer.Tags/0")).toBe("List is visible and cannot be edited.");
	for (const path of ["MeshRenderer.Empty/nested", "MeshRenderer.Empty", "Removed.Tags", "Malformed"]) {
		expect(edits.Append(path)).toBe("That list is not on this entity.");
	}
	expect(edits.DropItem("MeshRenderer.Tags/9")).toBe("That list is not on this entity.");
	expect(edits.Edit("Removed.Tags", "false", "List")).toBe("That field is not on this entity.");
	expect(edits.Edit("MeshRenderer.Empty/0", "false", "List")).toBe("That field is not on this entity.");
	expect(history.CanUndo()).toBe(false);
	expect(entity.Components[0]?.Props).toEqual({ Tags: ["lamp"], Empty: null });
});

it("rejects an uncopyable sparse list item without changing history", () => {
	const list = ["lamp"];
	list.length = 2;
	const entity: FTextEntity = {
		Name: "Lamp",
		Components: [{ Type: "MeshRenderer", Kind: "comp", Props: { Tags: list } }],
	};
	const history = new CSSceneHistory(() => true);
	const rows: FInspectorRow[] = [{
		Name: "Tags", Declared: "MeshRenderer.Tags", Text: "2", Editable: false, Append: true,
	}];
	const edits = new CSSceneComponentEdits({ Entities: [entity] }, () => entity, () => rows, history);

	expect(edits.Append("MeshRenderer.Tags")).toBe("Tags cannot be extended.");
	expect(list).toHaveLength(2);
	expect(history.CanUndo()).toBe(false);
});

it("refuses a second entity-owned renderer or material without changing history or filtering other scripts", () => {
	const scene = { Entities: [
		{ Name: "Box", bMapEntity: true, Components: [
			{ Kind: "comp" as const, Type: "MeshRenderer", Props: { Preset: "Box" } },
			{ Kind: "comp" as const, Type: "Material", Props: {} },
		] },
		{ Name: "Other", bMapEntity: true, Components: [] },
	] };
	const session = new CSSceneEditorSession(scene);
	session.SetTypes([
		{ Name: "CMeshRenderer", Language: "ts", Text: "class CMeshRenderer extends CComponent {}", DisplayName: "Mesh Renderer" },
		{ Name: "CMaterial", Language: "ts", Text: "class CMaterial extends CComponent {}" },
		{ Name: "CTask", Language: "ts", Text: "class CTask extends CComponent {}" },
	]);
	const before = session.Write();
	expect(session.Add("CMeshRenderer")).toContain("already has");
	expect(session.Add("CMaterial")).toContain("already has");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
	expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(["CTask"]);
	expect(session.Add("CTask")).toBe("CTask added");
	expect(session.Add("CTask")).toBe("CTask added");
	session.Selected = "Other";
	expect(session.AvailableCatalog().map(kind => kind.Name)).toEqual(["CMeshRenderer", "CMaterial", "CTask"]);
	expect(session.Add("CMeshRenderer")).toBe("CMeshRenderer added");
	expect(session.Undo()).toContain("undone");
	expect(session.AvailableCatalog().map(kind => kind.Name)).toContain("CMeshRenderer");
});

it.each(["StaticBody", "Kinematic Body"])("protects the renderer used by %s convex collision without mutating history", (type) => {
	const session = new CSSceneEditorSession({ Entities: [{
		Name: "Body", bMapEntity: true, Components: [
			{ Kind: "comp", Type: "MeshRenderer", Props: { Preset: "Box" } },
			{ Kind: "comp", Type: type, Props: { CollisionMode: "Convex", CollisionRenderer: 0 } },
		],
	}] });
	const before = session.Write();
	expect(session.Remove("MeshRenderer")).toContain(type + " requires");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
	expect(session.Remove(type)).toBe(type + " removed");
	expect(session.Remove("MeshRenderer")).toBe("MeshRenderer removed");
	expect(session.Undo()).toBe("MeshRenderer undone");
	expect(session.Undo()).toBe(type + " undone");
	expect(session.Write()).toBe(before);
});

it("protects renderer identity when deleting from a legacy map with multiple renderers", () => {
	const session = new CSSceneEditorSession({ Entities: [{
		Name: "Body", bMapEntity: true, Components: [
			{ Kind: "comp", Type: "MeshRenderer", Props: { Preset: "Box" } },
			{ Kind: "comp", Type: "Mesh Renderer", Props: { Preset: "Sphere" } },
			{ Kind: "comp", Type: "StaticBody", Props: { CollisionMode: "Convex", CollisionRenderer: 1 } },
		],
	}] });
	const before = session.Write();
	expect(session.Remove("MeshRenderer")).toContain("StaticBody requires");
	expect(session.Remove("Mesh Renderer")).toContain("StaticBody requires");
	expect(session.Write()).toBe(before);
	expect(session.CanUndo()).toBe(false);
	const body = session.Scene.Entities[0]!.Components[2]!;
	body.Props.CollisionRenderer = null;
	expect(session.Remove("MeshRenderer")).toBe("MeshRenderer removed");
	expect(session.Remove("Mesh Renderer")).toContain("StaticBody requires");
	expect(session.Undo()).toBe("MeshRenderer undone");
	body.Props.CollisionMode = "Simple";
	expect(session.Remove("Mesh Renderer")).toBe("Mesh Renderer removed");
});

it("revalidates convex renderer dependencies before history removes a renderer", () => {
	const session = new CSSceneEditorSession({ Entities: [{
		Name: "Body", bMapEntity: true, Components: [
			{ Kind: "comp", Type: "MeshRenderer", Props: { Preset: "Box" } },
			{ Kind: "comp", Type: "StaticBody", Props: { CollisionMode: "Simple" } },
		],
	}] });
	expect(session.Remove("MeshRenderer")).toBe("MeshRenderer removed");
	expect(session.Undo()).toBe("MeshRenderer undone");
	session.Scene.Entities[0]!.Components[1]!.Props.CollisionMode = "Convex";
	const before = session.Write();
	expect(session.Redo()).toContain("StaticBody requires");
	expect(session.Write()).toBe(before);
	expect(session.CanRedo()).toBe(true);
});
