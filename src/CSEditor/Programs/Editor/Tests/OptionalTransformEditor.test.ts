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
