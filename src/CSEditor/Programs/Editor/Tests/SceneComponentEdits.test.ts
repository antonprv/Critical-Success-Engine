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
