// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { EditorSession } from "../../../Modules/SceneEdit/Source/Session";

it("preserves redo on unchanged and rejected component edits", () => {
	const session = new EditorSession();
	expect(session.Edit("MeshRenderer.Power", "4")).toBe("Power set to 4");
	expect(session.Undo()).toBe("Power undone");

	expect(session.Edit("MeshRenderer.Power", "1")).toBe("Power set to 1");
	expect(session.Edit("MeshRenderer.Power", "{")).toBe("Power needs a number or text.");
	expect(session.DropItem("MeshRenderer.Tags/no")).toBe("That list is not on this entity.");
	expect(session.CanRedo()).toBe(true);
	expect(session.Redo()).toBe("Power redone");
});

it("replays an append to an empty component list", () => {
	const session = new EditorSession();
	expect(session.DropItem("MeshRenderer.Tags/0")).toContain(" removed");
	expect(session.Append("MeshRenderer.Tags")).toBe("Tags extended");
	expect(session.Write()).toContain('"Tags":[""]');
	expect(session.Undo()).toBe("Tags undone");
	expect(session.Write()).toContain('"Tags":[]');
	expect(session.Redo()).toBe("Tags redone");
	expect(session.Write()).toContain('"Tags":[""]');
});
