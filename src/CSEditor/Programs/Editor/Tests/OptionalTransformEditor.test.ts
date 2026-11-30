import { expect, it } from "vitest";
import { ReadMapSceneSource, PatchMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { ReadSceneSource, PatchSceneSource } from "../../../Modules/SceneEdit/Source/SceneSource";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { BuildViewportMarks } from "../../../Modules/SceneEdit/Source/ViewportMarks";

const source = JSON.stringify({
	version: 1, id: "group", name: "Group", description: "", coordinateVersion: 2,
	entities: [
		{ localEntityId: "group", name: "Group", hasTransform: false, components: [] },
		{ localEntityId: "legacy", name: "Legacy", components: [] },
		{ localEntityId: "explicit", name: "Explicit", hasTransform: true, components: [] },
	],
});

function Session(): CSSceneEditorSession {
	const read = ReadMapSceneSource(source);
	if ("Error" in read) throw new Error(read.Error);
	return new CSSceneEditorSession(read);
}

it("preserves explicit absence without synthetic spatial fields or edit history", () => {
	const session = Session();
	const group = session.Scene.Entities[0]!;
	expect(group.bHasTransform).toBe(false);
	expect(group).not.toHaveProperty("Scale");
	expect(session.Rows().map(row => row.Declared)).toEqual(["Entity.Name"]);
	expect(session.Edit("Transform.Position/0", "5")).toContain("not on");
	expect(session.ResetTransform()).toContain("no Transform");
	expect(session.ApplyInspectorTransform({ "Transform.Position/0": "5" })).toContain("no Transform");
	expect(session.EditPreview({ Name: "Group", Position: [1, 2, 3] })).toContain("no Transform");
	expect(session.Reparent("Group", "Legacy")).toContain("no Transform");
	expect(session.CanUndo()).toBe(false);
	expect(PatchMapSceneSource(source, session.Scene.Entities)).toEqual({ Text: source });
	session.Select("Legacy");
	expect(session.Rows().some(row => row.Declared === "Transform.Scale/0" && row.Text === "1")).toBe(true);
	session.Select("Explicit");
	expect(session.Scene.Entities[2]!.bHasTransform).toBe(true);
	expect(session.Rows().some(row => row.Declared === "Transform.Position/0")).toBe(true);
});

it("retains absence through copy, paste, duplicate, history and text snapshots", () => {
	const session = Session();
	expect(session.Copy()).toBe("Group copied");
	expect(session.Paste()).toBe("Group 2 pasted");
	expect(session.Duplicate()).toBe("Group 3 duplicated");
	expect(session.Undo()).toBe("Group 3 undone");
	expect(session.Redo()).toBe("Group 3 redone");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	const map = JSON.parse(saved.Text);
	const groups = map.entities.filter((e: { hasTransform?: boolean }) => e.hasTransform === false);
	expect(groups).toHaveLength(3);
	expect(new Set(groups.map((e: { localEntityId: string }) => e.localEntityId)).size).toBe(3);
	for (const group of groups) {
		expect(group).not.toHaveProperty("position");
		expect(group).not.toHaveProperty("scale");
	}
	const restored = new CSSceneEditorSession();
	expect(restored.RestoreState(session.CaptureState())).toBe(true);
	expect(restored.Scene.Entities.filter(e => e.bHasTransform === false)).toHaveLength(3);
	expect(restored.Rows().map(row => row.Declared)).toEqual(["Entity.Name"]);
	expect(restored.Undo()).toBe("Group 3 undone");
});

it("refuses unsafe additions and hides spatial marks even for malformed group data", () => {
	const session = Session();
	session.SetTypes([{ Name: "CMeshRenderer", Language: "ts", Text: "class CMeshRenderer extends CComponent {}" }]);
	expect(session.AvailableCatalog()).toEqual([]);
	expect(session.Add("CMeshRenderer")).toContain("requires Transform");
	expect(session.CanUndo()).toBe(false);
	const group = session.Scene.Entities[0]!;
	group.Components.push({ Kind: "comp", Type: "MeshRenderer", Props: { Preset: "Box" } });
	expect(BuildViewportMarks([group])).toEqual([]);
	group.Position = [1, 2, 3];
	expect(PatchMapSceneSource(source, session.Scene.Entities)).toHaveProperty("Error");
});

it("projects literal source presence and refuses contradictory or ambiguous source edits", () => {
	const text = 'export const scene = { entities: [Ent("Group", [], { hasTransform: false })] };';
	const read = ReadSceneSource(text);
	if ("Error" in read) throw new Error(read.Error);
	expect(read.Entities[0]!.bHasTransform).toBe(false);
	expect(new CSSceneEditorSession(read).Rows().map(row => row.Declared)).toEqual(["Entity.Name"]);
	expect(PatchSceneSource(text, read.Entities)).toEqual({ Text: text });
	read.Entities[0]!.Position = [1, 2, 3];
	expect(PatchSceneSource(text, read.Entities)).toHaveProperty("Error");
	expect(ReadSceneSource(text.replace("false", "flag"))).toHaveProperty("Error");
	expect(ReadSceneSource(text.replace("false", "false, position: [1,2,3]"))).toHaveProperty("Error");
});

it("adds and removes a map Transform atomically and preserves legacy omission across saves and undo", () => {
	const session = Session();
	const group = session.Scene.Entities[0]!;
	expect(session.SetTransformPresence(true)).toBe("Transform added");
	expect(group).toMatchObject({ bHasTransform: true, Position: [0, 0, 0], Scale: [1, 1, 1] });
	expect(session.SetTransformPresence(true)).toContain("already");
	expect(session.Undo()).toBe("Group undone");
	expect(group.bHasTransform).toBe(false);
	expect(group).not.toHaveProperty("Position");
	expect(session.CanUndo()).toBe(false);
	expect(session.Redo()).toBe("Group redone");
	expect(session.ApplyInspectorTransform({ "Transform.Position/0": "2.5", "Transform.Scale/1": "3" })).toBe("Group transformed");
	const pose = structuredClone(group);
	expect(session.SetTransformPresence(false)).toBe("Transform removed");
	expect(group).not.toHaveProperty("Position");
	expect(group).not.toHaveProperty("Scale");
	expect(group).not.toHaveProperty("Rotation");
	expect(session.SetTransformPresence(false)).toContain("already");
	const removed = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in removed) throw new Error(removed.Error);
	expect(JSON.parse(removed.Text).entities[0]).toMatchObject({ hasTransform: false });
	expect(session.Undo()).toBe("Group undone");
	expect(group).toEqual(pose);
	expect(session.Redo()).toBe("Group redone");
	session.Select("Legacy");
	expect(session.SetTransformPresence(false)).toBe("Transform removed");
	const legacyRemoved = PatchMapSceneSource(removed.Text, session.Scene.Entities);
	if ("Error" in legacyRemoved) throw new Error(legacyRemoved.Error);
	expect(JSON.parse(legacyRemoved.Text).entities[1].hasTransform).toBe(false);
	expect(session.Undo()).toBe("Legacy undone");
	const legacyRestored = PatchMapSceneSource(legacyRemoved.Text, session.Scene.Entities);
	if ("Error" in legacyRestored) throw new Error(legacyRestored.Error);
	expect(JSON.parse(legacyRestored.Text).entities[1]).not.toHaveProperty("hasTransform");
});

it("refuses removal when dependencies or hierarchy require a pose, without mutating history", () => {
	const session = Session();
	session.Select("Legacy");
	const entity = session.Scene.Entities[1]!;
	entity.Components.push({ Kind: "comp", Type: "Mesh Renderer", Props: {} });
	const before = structuredClone(entity);
	expect(session.SetTransformPresence(false)).toContain("requires Transform");
	expect(entity).toEqual(before);
	expect(session.CanUndo()).toBe(false);
	entity.Components.length = 0;
	session.Scene.Entities[2]!.Parent = "Legacy";
	expect(session.SetTransformPresence(false)).toContain("children");
	expect(session.CanUndo()).toBe(false);
	const script = new CSSceneEditorSession('Ent("Code", [])');
	expect(script.SetTransformPresence(false)).toContain("Code");
	expect(script.CanUndo()).toBe(false);
	session.Select("");
	expect(session.SetTransformPresence(true)).toContain("Select");
});

it("creates an explicit non-spatial group without changing legacy Empty behavior", () => {
	const session = Session();
	expect(session.Create("group", false)).toContain("map");
	expect(session.CanUndo()).toBe(false);
	expect(session.Create("group", true)).toBe("Group 2 added");
	expect(session.Scene.Entities.at(-1)).toMatchObject({ bMapEntity: true, bHasTransform: false, Components: [] });
	expect(session.Scene.Entities.at(-1)).not.toHaveProperty("Position");
	expect(session.Undo()).toBe("Group 2 undone");
	expect(session.Redo()).toBe("Group 2 redone");
	expect(session.Create("empty", true)).toBe("Entity added");
	expect(session.Scene.Entities.at(-1)).toHaveProperty("Position");
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	expect(JSON.parse(saved.Text).entities.at(-2)).toMatchObject({ name: "Group 2", hasTransform: false });
});

it("removes Transform only for resolved non-spatial components and preserves their data across save and history", () => {
	const session = Session();
	session.Select("Legacy");
	const types = [
		{ Name: "CBootstrap", Language: "ts" as const, Text: "class CBootstrap extends CComponent {}", bRequiresTransform: false as const },
		{ Name: "CMeshRenderer", Language: "ts" as const, Text: "class CMeshRenderer extends CComponent {}", MapKey: "MeshRenderer" },
	];
	session.SetTypes(types);
	const entity = session.Scene.Entities[1]!;
	entity.Position = [2, 3, 4];
	entity.Rotation = [0, 0, 0, 1];
	entity.Scale = [2, 3, 4];
	entity.Components.push({ Kind: "comp", Type: "Bootstrap", Props: { Count: 7 } });
	const before = structuredClone(entity);
	expect(session.SetTransformPresence(false)).toBe("Transform removed");
	expect(entity).not.toHaveProperty("Position");
	expect(entity).not.toHaveProperty("Rotation");
	expect(entity).not.toHaveProperty("Scale");
	expect(entity.Components).toEqual(before.Components);
	const saved = PatchMapSceneSource(source, session.Scene.Entities);
	if ("Error" in saved) throw new Error(saved.Error);
	const reopened = ReadMapSceneSource(saved.Text);
	if ("Error" in reopened) throw new Error(reopened.Error);
	expect(reopened.Entities[1]).toMatchObject({ bHasTransform: false, Components: before.Components });
	expect(session.Undo()).toBe("Legacy undone");
	expect(entity).toEqual(before);
	session.SetTypes([{ Name: "CBootstrap", Language: "ts", Text: "class CBootstrap extends CComponent {}" }, types[1]!]);
	expect(session.Redo()).toContain("Bootstrap requires Transform");
	expect(entity).toEqual(before);
	expect(session.CanRedo()).toBe(true);
	session.SetTypes(types);
	expect(session.Redo()).toBe("Legacy redone");
	expect(entity.bHasTransform).toBe(false);
});

it("refuses removal for unresolved, disabled, ambiguous and managed components even after a non-spatial component", () => {
	const session = Session();
	session.Select("Legacy");
	const types = [
		{ Name: "CBootstrap", Language: "ts" as const, Text: "class CBootstrap extends CComponent {}", bRequiresTransform: false as const },
		{ Name: "CDisabled", Language: "ts" as const, Text: "class CDisabled extends CComponent {}", bRequiresTransform: false as const, Selectable: false, UnavailableModule: "Physics" },
		{ Name: "CAmbiguous", Language: "ts" as const, Text: "class CAmbiguous extends CComponent {}", bRequiresTransform: false as const, MapKey: "Shared" },
		{ Name: "COther", Language: "ts" as const, Text: "class COther extends CComponent {}", MapKey: "Shared" },
	];
	session.SetTypes(types);
	const entity = session.Scene.Entities[1]!;
	for (const component of [
		{ Kind: "comp" as const, Type: "Unknown", Props: {} },
		{ Kind: "comp" as const, Type: "Disabled", Props: {} },
		{ Kind: "comp" as const, Type: "Shared", Props: {} },
		{ Kind: "csharp" as const, Type: "Bootstrap", Props: {} },
	]) {
		entity.Components = [{ Kind: "comp", Type: "Bootstrap", Props: {} }, component];
		const before = structuredClone(entity);
		expect(session.SetTransformPresence(false)).toContain(component.Type + " requires Transform");
		expect(entity).toEqual(before);
		expect(session.CanUndo()).toBe(false);
	}
});
