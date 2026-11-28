// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { CSSceneClipboard, SceneClipboard } from "../../../Modules/SceneEdit/Source/SceneClipboard";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { CSSceneComponentEdits, SceneComponentEdits } from "../../../Modules/SceneEdit/Source/SceneComponentEdits";
import { CSSceneEntityEdits, SceneEntityEdits } from "../../../Modules/SceneEdit/Source/SceneEntityEdits";
import { CSSceneTransformEdits, SceneTransformEdits } from "../../../Modules/SceneEdit/Source/SceneTransformEdits";

it("uses canonical scene edit constructors", () => {
	expect(CSSceneComponentEdits.name).toBe("CSSceneComponentEdits");
	expect(SceneComponentEdits).toBe(CSSceneComponentEdits);
	expect(CSSceneEntityEdits.name).toBe("CSSceneEntityEdits");
	expect(SceneEntityEdits).toBe(CSSceneEntityEdits);
	expect(CSSceneTransformEdits.name).toBe("CSSceneTransformEdits");
	expect(SceneTransformEdits).toBe(CSSceneTransformEdits);
});

it("uses the canonical scene clipboard constructor", () => {
	expect(SceneClipboard).toBe(CSSceneClipboard);
	expect(CSSceneClipboard.name).toBe("CSSceneClipboard");
});

it("pastes a child in world space and selects the remaining neighbor on undo", () => {
	const session = new CSSceneEditorSession({ Entities: [
		{ Name: "Parent", Components: [], Position: [10, 0, 0] },
		{ Name: "Child", Components: [], Parent: "Parent", Position: [2, 0, 0] },
	] });
	expect(session.CanPaste()).toBe(false);
	session.Select("Child");
	expect(session.Copy()).toBe("Child copied");
	expect(session.CanPaste()).toBe(true);
	session.Select("");
	expect(session.Paste()).toBe("Child 2 pasted");
	expect(session.Scene.Entities.at(-1)).toMatchObject({ Name: "Child 2", Position: [13, 0, 0] });
	expect(session.Scene.Entities.at(-1)).not.toHaveProperty("Parent");
	expect(session.Undo()).toBe("Child 2 undone");
	expect(session.Selected).toBe("Child");
	expect(session.Redo()).toBe("Child 2 redone");
	expect(session.Selected).toBe("Child 2");
});

it("duplicates and pastes entities without an authored position", () => {
	const session = new CSSceneEditorSession({ Entities: [{ Name: "Marker", Components: [] }] });
	expect(session.Duplicate()).toBe("Marker 2 duplicated");
	expect(session.Copy()).toBe("Marker 2 copied");
	expect(session.Paste()).toBe("Marker 3 pasted");
	expect(session.Scene.Entities.at(-1)).not.toHaveProperty("Position");
});
