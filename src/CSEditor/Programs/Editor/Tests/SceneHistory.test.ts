// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { ApplyHistoryStep } from "../../../Modules/SceneEdit/Source/SceneHistory";
import type { FTextEntity } from "../../../Modules/SceneEdit/Source/SceneText";

it("replays a captured deletion and restores the selection", () => {
	const original = new CSSceneEditorSession('Ent("First", [])\nEnt("Second", [])');
	original.Delete();
	const reopened = new CSSceneEditorSession();
	expect(reopened.RestoreState(original.CaptureState())).toBe(true);
	expect(reopened.Undo()).toBe("First undone");
	expect(reopened.Names()).toEqual(["First", "Second"]);
	expect(reopened.Selected).toBe("First");
	expect(reopened.Redo()).toBe("First redone");
	expect(reopened.Names()).toEqual(["Second"]);
	expect(reopened.Selected).toBe("Second");
});

it("treats the empty selection after replaying the final deletion as success", () => {
	const session = new CSSceneEditorSession('Ent("Only", [])');
	session.Delete();
	expect(session.Undo()).toBe("Only undone");
	expect(session.Redo()).toBe("Only redone");
	expect(session.Names()).toEqual([]);
	expect(session.Selected).toBe("");
});

it("replays saved rename, hierarchy and transform commands", () => {
	const parent: FTextEntity = { Name: "Parent", Components: [] };
	const child: FTextEntity = { Name: "Child", Parent: "Parent", Position: [1, 2, 3], Components: [] };
	const scene = [parent, child];
	expect(ApplyHistoryStep(scene, { Kind: "rename", Before: "Parent", After: "New" }, true)).toBe("New");
	expect(child.Parent).toBe("New");
	ApplyHistoryStep(scene, { Kind: "parent", Name: "Child", Before: { Parent: "New", Position: [1, 2, 3] }, After: {} }, true);
	expect(child).not.toHaveProperty("Parent");
	expect(child).not.toHaveProperty("Position");
	ApplyHistoryStep(scene, { Kind: "rotation", Name: "Child", Before: [0, 0, 0, 1], After: [0, 1, 0, 0] }, true);
	expect(child.Rotation).toEqual([0, 1, 0, 0]);
	ApplyHistoryStep(scene, {
		Kind: "pose", Name: "Child", BeforePosition: [0, 0, 0], BeforeRotation: [0, 1, 0, 0],
		AfterPosition: [3, 2, 1], AfterRotation: [0, 0, 0, 1],
	}, true);
	expect(child).toMatchObject({ Position: [3, 2, 1], Rotation: [0, 0, 0, 1] });
	ApplyHistoryStep(scene, { Kind: "preview", Name: "Child", Before: { Name: "Child" }, After: { Name: "Child", Size: [2, 2, 2] } }, true);
	expect(child).toMatchObject({ Position: [3, 2, 1], Size: [2, 2, 2] });
});

it("applies component removal after a reorder and refuses stale history", () => {
	const component = { Kind: "comp" as const, Type: "MeshRenderer", Props: {} };
	const other = { Kind: "comp" as const, Type: "FixedCamera", Props: {} };
	const entity: FTextEntity = {
		Name: "Lamp",
		Components: [other, component],
	};
	const scene = [entity];
	const removal = { Kind: "remove" as const, Name: "Lamp", Index: 0, Component: component };
	expect(ApplyHistoryStep(scene, removal, true)).toBe("Lamp");
	expect(entity.Components).toEqual([other]);
	expect(ApplyHistoryStep(scene, removal, true)).toBeUndefined();
	expect(ApplyHistoryStep(scene, { Kind: "add", Name: "Lamp", Component: component }, false)).toBeUndefined();
	expect(entity.Components).toEqual([other]);
});

it("restores the redo stack and clears it when a new edit is recorded", () => {
	const original = new CSSceneEditorSession('Ent("First", [])');
	original.Rename("Second");
	original.Undo();

	const reopened = new CSSceneEditorSession();
	expect(reopened.RestoreState(original.CaptureState())).toBe(true);
	expect(reopened.CanRedo()).toBe(true);
	expect(reopened.Redo()).toBe("Second redone");
	expect(reopened.Undo()).toBe("First undone");
	reopened.Rename("Third");
	expect(reopened.CanRedo()).toBe(false);
	expect(reopened.Redo()).toBe("Nothing to redo.");
	expect(reopened.Names()).toEqual(["Third"]);
});

it("refuses invalid snapshots without replacing the active scene or history", () => {
	const session = new CSSceneEditorSession('Ent("First", [])');
	session.Rename("Renamed");
	const before = session.CaptureState();
	for (const invalid of [
		"{", "null", "1", "{}",
		JSON.stringify({ Text: session.Write(), Undo: null, Redo: [] }),
		JSON.stringify({ Text: session.Write(), Undo: [], Redo: null }),
		JSON.stringify({ Text: "unrecognized syntax", Undo: [], Redo: [] }),
	]) {
		expect(session.RestoreState(invalid)).toBe(false);
		expect(session.CaptureState()).toBe(before);
	}
	expect(session.Undo()).toBe("First undone");
});

it("restores snapshots without selection metadata and prefers a saved local id", () => {
	const session = new CSSceneEditorSession();
	const data = { Text: 'Ent("First", [])\nEnt("Second", [], { localEntityId: "second" })', Undo: [], Redo: [] };
	expect(session.RestoreState(JSON.stringify(data))).toBe(true);
	expect(session.Selected).toBe("First");
	expect(session.RestoreState(JSON.stringify({ ...data, SelectedLocalId: "second", SelectedName: "First" }))).toBe(true);
	expect(session.Selected).toBe("Second");
});

it("protects parents from deletion and replays their children's parent links on rename", () => {
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Parent", Components: [] },
		{ Name: "Child", Parent: "Parent", Components: [] },
	] });
	expect(session.Delete()).toBe("Move the children before deleting their parent.");
	expect(session.CanUndo()).toBe(false);
	expect(session.Rename("Renamed")).toBe("Name set to Renamed");
	expect(session.Hierarchy()[1]).toEqual({ Name: "Child", Parent: "Renamed" });
	expect(session.Undo()).toBe("Parent undone");
	expect(session.Hierarchy()[1]).toEqual({ Name: "Child", Parent: "Parent" });
	expect(session.Redo()).toBe("Renamed redone");
	expect(session.Hierarchy()[1]).toEqual({ Name: "Child", Parent: "Renamed" });
});

it("uses a free name for a placed model and restores the previous selection on undo", () => {
	const session = new CSSceneEditorSession('Ent("model", [])');
	expect(session.PlaceModel("Content/Models/model.gltf")).toBe("model 2 added");
	expect(session.Names()).toEqual(["model", "model 2"]);
	expect(session.Undo()).toBe("model 2 undone");
	expect(session.Selected).toBe("model");
	expect(session.Redo()).toBe("model 2 redone");
	expect(session.Selected).toBe("model 2");
});
