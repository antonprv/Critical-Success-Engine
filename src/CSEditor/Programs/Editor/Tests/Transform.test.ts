// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSSceneCopyStore } from "../../../Modules/SceneEdit/Source/SceneCopies";
import { CSSceneHistory } from "../../../Modules/SceneEdit/Source/SceneHistory";
import { CSSceneTransformEdits } from "../../../Modules/SceneEdit/Source/SceneTransformEdits";
import type { FTextEntity } from "../../../Modules/SceneEdit/Source/SceneText";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { DegreesFromQuaternion, QuaternionFromDegrees } from "../../../Modules/SceneEdit/Source/Orientation";

const Scene = [
	`Ent("Lamp", [Comp("MeshRenderer", {})], { position: [0, 1, 0], localEntityId: "lamp" })`,
	`Ent("Camera", [], { position: [0, 2, 4], rotation: [0, 0.707107, 0, 0.707107], localEntityId: "camera" })`,
	`Ent("Legacy", [], { position: [1, 0, 0], rotation: [1, 0, 0, 0.2] })`,
].join("\n");

describe("transform section", () => {
	it("applies Inspector fields together and rejects invalid drafts without changing the scene", () => {
		const session = new CSSceneEditorSession(Scene);
		const position = "Transform.Position/0";
		const rotation = "Transform.Rotation/2";
		expect(session.ApplyInspectorTransform({ [position]: "4", [rotation]: " " })).toBe("Rotation.z needs a number.");
		expect(session.Marks()[0]?.X).toBe(0);
		expect(session.CanUndo()).toBe(false);
		expect(session.ApplyInspectorTransform({ [position]: "4", [rotation]: "90" })).toBe("Lamp transformed");
		expect(session.Marks()[0]).toMatchObject({ X: 4, Rotation: QuaternionFromDegrees([0, 90, 0]) });
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Marks()[0]?.X).toBe(0);
		expect(session.Marks()[0]).not.toHaveProperty("Rotation");
		expect(session.CanUndo()).toBe(false);
	});

	it("restores an implicit position after undoing an Inspector change", () => {
		const session = new CSSceneEditorSession('Ent("Empty", [])');
		expect(session.ApplyInspectorTransform({ "Transform.Position/0": "3" })).toBe("Empty transformed");
		expect(session.Write()).toContain("position: [3, 0, 0]");
		expect(session.Undo()).toBe("Empty undone");
		expect(session.Write()).not.toContain("position:");
	});

	it("commits a viewport gesture as one undo step and restores absent rotation", () => {
		const session = new CSSceneEditorSession(Scene);
		expect(session.EditPreview({ Name: "Camera", Position: [2, 3, 4] })).toBe("Select an object in Preview.");
		const rotation = [...QuaternionFromDegrees([0, 90, 0])] as [number, number, number, number];
		expect(session.EditPreview({ Name: "Lamp", Position: [4, 3, 2], Rotation: [...rotation] })).toBe("Lamp transformed");
		expect(session.Marks()[0]).toMatchObject({ X: 4, Y: 3, Z: 2, Rotation: [...rotation] });
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Marks()[0]).toMatchObject({ X: 0, Y: 1, Z: 0 });
		expect(session.Marks()[0]).not.toHaveProperty("Rotation");
		expect(session.CanUndo()).toBe(false);
		expect(session.Redo()).toBe("Lamp redone");
		expect(session.Marks()[0]?.Rotation).toEqual(rotation);
	});

	it("keeps a quaternion through degrees, reset, undo and a second copy", () => {
		const yaw = QuaternionFromDegrees([0, 90, 0]);
		expect(DegreesFromQuaternion(yaw)[1]).toBe(90);
		const session = new CSSceneEditorSession(Scene);
		expect(session.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("0");
		expect(session.Rows().find((row) => row.Kind === "reset")?.Name).toBe("Reset transform");
		expect(session.Edit("Transform.Rotation/2", "90")).toBe("Rotation.z set to 90");
		expect(session.Write()).toContain(`rotation: [${yaw.join(", ")}]`);
		expect(session.Write()).not.toContain("rotation: [0, 90, 0]");
		const reopened = new CSSceneEditorSession(session.Write());
		reopened.Select("Lamp");
		expect(reopened.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("90");
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("0");

		session.Select("Camera");
		expect(session.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("90");
		session.Select("Legacy");
		expect(session.KeptText().some((line) => line.includes("Legacy.rotation"))).toBe(true);
		expect(session.Rows().some((row) => row.Declared.startsWith("Transform.Rotation/"))).toBe(false);

		session.Select("Lamp");
		session.Edit("Transform.Position/0", "3");
		session.Edit("Transform.Rotation/0", "20");
		expect(session.ResetTransform()).toBe("Transform reset");
		expect(session.Rows().find((row) => row.Declared === "Transform.Position/0")?.Text).toBe("0");
		expect(session.Rows().find((row) => row.Declared === "Transform.Rotation/0")?.Text).toBe("0");
		expect(session.Undo()).toBe("Lamp undone");
		expect(session.Rows().find((row) => row.Declared === "Transform.Position/0")?.Text).toBe("3");
		expect(session.Rows().find((row) => row.Declared === "Transform.Rotation/0")?.Text).toBe("20");
		expect(session.ResetTransform()).toBe("Transform reset");
		expect(session.ResetTransform()).toBe("Transform is already reset.");

		const copies = new CSSceneCopyStore();
		const east = new CSSceneEditorSession(Scene);
		east.Select("Lamp");
		east.Edit("Transform.Rotation/2", "15");
		expect(copies.Unload(east, "town", "east")).toBe(true);
		const west = new CSSceneEditorSession(Scene);
		west.Select("Lamp");
		west.Edit("Transform.Rotation/2", "40");
		expect(copies.Unload(west, "town", "west")).toBe(true);
		expect(copies.Load(east, "town", "east")).toBe(true);
		expect(east.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("15");
		expect(copies.Load(east, "town", "west")).toBe(true);
		expect(east.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("40");
		expect(copies.Load(east, "town", "east")).toBe(true);
		expect(east.Rows().find((row) => row.Declared === "Transform.Rotation/2")?.Text).toBe("15");
	});
});

it("converts a world-space child edit to local pose and undoes it", () => {
	const quarterTurn = QuaternionFromDegrees([0, 90, 0]);
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Parent", Position: [5, 0, 0], Rotation: [...quarterTurn], Components: [] },
		{ Name: "Child", Parent: "Parent", Position: [2, 0, 0], Components: [] },
	] });
	const child = () => session.Marks().find((mark) => mark.Name === "Child")!;
	session.Select("Child");
	expect(session.Reparent("Child", "Missing")).toBe("Choose a parent in this scene.");
	expect(session.Reparent("Child", "Parent")).toBe("Parent unchanged.");
	expect(session.EditWorldPreview({
		Name: "Child", Position: [5, 2, -4], Rotation: [0, 0, 0, 1],
	})).toBe("Child transformed");
	expect(child().X).toBeCloseTo(5);
	expect(child().Y).toBeCloseTo(2);
	expect(child().Z).toBeCloseTo(-4);
	expect(Math.abs(child().Rotation![3])).toBeCloseTo(1);
	expect(session.Undo()).toBe("Child undone");
	expect(child().Z).toBeCloseTo(-2);
	expect(session.CanUndo()).toBe(false);
	expect(session.Move("Child", 5, -3)).toBe("Child transformed");
	expect(child().Z).toBeCloseTo(-3);
});

it("rejects an invalid size and records a valid inspector size edit", () => {
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Platform", Position: [0, 0, 0], Size: [2, 1, 4], Components: [] },
	] });
	const field = "Transform.Size/1";
	expect(session.Edit(field, "0")).toBe("Size must be greater than zero.");
	expect(session.ApplyInspectorTransform({ [field]: "-1" })).toBe("Size must be greater than zero.");
	expect(session.CanUndo()).toBe(false);
	expect(session.Edit(field, "6")).toBe("Platform transformed");
	expect(session.Scene.Entities[0]?.Size).toEqual([2, 1, 6]);
	expect(session.Undo()).toBe("Platform undone");
	expect(session.Scene.Entities[0]?.Size).toEqual([2, 1, 4]);
});

it("keeps computed transforms and restores an authored rotation", () => {
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Computed", Position: [1, 0, 0], Pending: [{ Key: "rotation", Text: "rotation()" }], Components: [] },
		{ Name: "Authored", Position: [0, 0, 0], Rotation: [0, 0, 0, 1], Components: [] },
	] });
	const rotation = QuaternionFromDegrees([0, 90, 0]);
	expect(session.Reparent("Computed", "Authored")).toContain("computed transform");
	expect(session.EditPreview({ Name: "Computed", Rotation: [...rotation] })).toBe("Transform unchanged.");
	expect(session.CanUndo()).toBe(false);
	session.Select("Authored");
	expect(session.EditPreview({ Name: "Authored", Rotation: [...rotation] })).toBe("Authored transformed");
	expect(session.Undo()).toBe("Authored undone");
	expect(session.Scene.Entities[1]?.Rotation).toEqual([0, 0, 0, 1]);
});

it("validates moves and keeps no-op or rejected drafts out of history", () => {
	const session = new CSSceneEditorSession(Scene);
	expect(session.Move("Missing", 0, 0)).toBe("That entity has no position.");
	expect(session.Move("Lamp", NaN, 0)).toBe("That position is not a number.");
	expect(session.Move("Lamp", 0, Infinity)).toBe("That position is not a number.");
	expect(session.Move("Lamp", 0, 0)).toBe("Lamp moved");
	expect(session.Edit("Transform.Position/0", "0")).toBe("Position.x set to 0");
	expect(session.Edit("Transform.Rotation/0", "0")).toBe("Rotation.x set to 0");
	expect(session.EditWorldPreview({ Name: "Lamp", Position: [0, 1, 0] })).toBe("Transform unchanged.");
	expect(session.Reparent("Missing", "")).toBe("Choose a parent in this scene.");
	expect(session.CanUndo()).toBe(false);
	session.Select("");
	expect(session.ResetTransform()).toBe("Select an entity first.");
	expect(session.ApplyInspectorTransform({})).toBe("Select an object in Preview.");
});

it("preserves other source expressions when resetting a computed rotation", () => {
	const session = new CSSceneEditorSession({ Entities: [{
		Name: "Box", Components: [], Rotation: [...QuaternionFromDegrees([0, 90, 0])],
		Pending: [{ Key: "rotation", Text: "rotation()" }, { Key: "scale", Text: "size()" }],
	}] });
	expect(session.ResetTransform()).toBe("Transform reset");
	expect(session.Scene.Entities[0]?.Pending).toEqual([{ Key: "scale", Text: "size()" }]);
	expect(session.EditPreview({ Name: "Box", Rotation: [1, 0, 0, 0] })).toBe("Box transformed");
});

it("rejects stale direct inspector coordinates and non-finite numeric input", () => {
	let selected: FTextEntity | undefined = undefined;
	const history = new CSSceneHistory(() => true);
	const edits = new CSSceneTransformEdits({ Entities: [] }, history, () => selected, () => [], () => {}, () => {});
	expect(edits.EditPosition("Position", "Transform.Position/0", "1")).toContain("not on");
	expect(edits.EditRotation("Rotation", "Transform.Rotation/0", "1")).toContain("not on");
	expect(edits.EditSize("Transform.Size/0", "1")).toContain("greater than zero");

	selected = { Name: "Box", Position: [0, 0, 0], Size: [1, 1, 1], Components: [] };
	const huge = "9".repeat(400);
	for (const [prefix, edit] of [
		["Position", edits.EditPosition.bind(edits)],
		["Rotation", edits.EditRotation.bind(edits)],
	] as const) {
		expect(edit(prefix, `Transform.${prefix}/3`, "1")).toContain("not on");
		for (const text of ["", "bad", huge]) {
			expect(edit(prefix, `Transform.${prefix}/0`, text)).toContain("needs a number");
		}
	}
	for (const text of [" ", "Infinity"]) {
		expect(edits.EditSize("Transform.Size/0", text)).toContain("greater than zero");
	}
	expect(history.CanUndo()).toBe(false);
});

it("replays rotation-only child edits and restores implicit local coordinates", () => {
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Parent", Position: [5, 0, 0], Components: [] },
		{ Name: "Child", Parent: "Parent", Components: [] },
	] });
	session.Select("Child");
	expect(session.Reparent("Child", "")).toBe("Child moved to scene root");
	expect(session.Undo()).toBe("Child undone");
	expect(session.Scene.Entities[1]).not.toHaveProperty("Position");
	expect(session.Redo()).toBe("Child redone");
	expect(session.Reparent("Child", "Parent")).toBe("Child parented to Parent");
	const rotation = QuaternionFromDegrees([0, 90, 0]);
	expect(session.EditWorldPreview({ Name: "Child", Rotation: [...rotation] })).toBe("Child transformed");

	session.Select("Parent");
	expect(session.ResetTransform()).toBe("Transform reset");
	expect(session.Scene.Entities[0]?.Rotation).toEqual([0, 0, 0, 1]);
});
