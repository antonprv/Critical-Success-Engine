// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { CSSceneCopyStore } from "../../../Modules/SceneEdit/Source/SceneCopies";
import { SceneOutline } from "../ProjectServe";
import { CSScenePlacement, ScenePlacement } from "../../../Modules/SceneEdit/Source/ScenePlacement";

it("uses the canonical scene placement constructor", () => {
	expect(ScenePlacement).toBe(CSScenePlacement);
	expect(CSScenePlacement.name).toBe("CSScenePlacement");
});

const Manifest = [
	`Ent("Lamp", [Comp("MeshRenderer", {})], { position: [0, 1, 0], localEntityId: "lamp", note: MeshForShape(Lamp) })`,
	`Ent("Camera", [], { position: [0, 2, 4], localEntityId: "camera" })`,
	`Ent("Legacy", [], { position: [1, 0, 0] })`,
].join("\n");

describe("explicit local entity ids", () => {
	it("keeps the address through rename, reorder, save and reopen of two scene copies", () => {
		const outlined = SceneOutline(Manifest);
		expect(outlined.find((entity) => entity.Name === "Lamp")?.LocalId).toBe("lamp");
		expect(outlined.find((entity) => entity.Name === "Legacy")?.LocalId).toBeUndefined();
		expect(outlined.find((entity) => entity.Name === "Lamp")?.Pending).toEqual([{ Key: "note", Text: "MeshForShape(Lamp)" }]);

		const first = new CSSceneEditorSession(Manifest);
		expect(first.KeptText()).toEqual(["Lamp.note was kept as text and was not evaluated."]);
		const second = new CSSceneEditorSession(Manifest);
		expect(first.Select("Lamp")).toBe(true);
		expect(first.Address()).toEqual({ LocalId: "lamp" });
		expect(first.Rename("Torch")).toBe("Name set to Torch");
		expect(first.Selected).toBe("Torch");
		expect(first.Address()).toEqual({ LocalId: "lamp" });
		expect(first.Reorder(1)).toContain("moved in the list");
		expect(first.Scene.Entities.map((entity) => entity.Name)).toEqual(["Camera", "Torch", "Legacy"]);
		expect(first.Scene.Entities.map((entity) => entity.LocalId)).toEqual(["camera", "lamp", undefined]);
		expect(second.Scene.Entities.find((entity) => entity.LocalId === "lamp")?.Name).toBe("Lamp");
		expect(second.Selected).toBe("Lamp");
		expect(second.Address()).toEqual({ LocalId: "lamp" });

		const saved = first.Write();
		expect(saved).toContain("note: MeshForShape(Lamp)");
		const reopened = new CSSceneEditorSession(saved);
		expect(reopened.KeptText()).toEqual(["Torch.note was kept as text and was not evaluated."]);
		expect(reopened.SelectLocal("lamp")).toBe(true);
		expect(reopened.Selected).toBe("Torch");
		expect(reopened.Address()).toEqual({ LocalId: "lamp" });
		expect(reopened.Scene.Entities.map((entity) => entity.LocalId)).toEqual(first.Scene.Entities.map((entity) => entity.LocalId));
		expect(reopened.SelectLocal("missing")).toBe(false);

		expect(reopened.Select("Legacy")).toBe(true);
		expect(reopened.Address()).toBeNull();
		expect(reopened.PlaceInWorld(" ")).toBe("That address needs an explicit id.");
		expect(reopened.PlaceInWorld("lamp")).toBe("That address is already used.");
		expect(reopened.PlaceInWorld("legacy")).toBe("legacy");
		expect(reopened.Address()).toEqual({ LocalId: "legacy" });
		expect(reopened.PlaceInWorld("other")).toBe("legacy");

		const copies = new CSSceneCopyStore();
		expect(copies.Unload(first, " ", "east")).toBe(false);
		expect(copies.Unload(first, "town", "east")).toBe(true);
		const other = new CSSceneEditorSession(Manifest);
		other.SelectLocal("camera");
		other.Rename("Eye");
		expect(copies.Unload(other, "town", "west")).toBe(true);
		expect(copies.Outline("town", "east")?.map((entity) => entity.Name)).toEqual(["Camera", "Torch", "Legacy"]);
		expect(copies.Outline("town", "east")?.map((entity) => entity.LocalId)).toEqual(["camera", "lamp", undefined]);
		expect(copies.Outline("town", "nope")).toBeNull();
		const duringOutline = first.Selected;
		expect(copies.Outline("town", "east")?.[1]?.LocalId).toBe("lamp");
		expect(first.Selected).toBe(duringOutline);
		expect(first.CanUndo()).toBe(true);
		const live = first.Selected;
		expect(copies.Load(first, "town", "missing")).toBe(false);
		expect(first.Selected).toBe(live);
		expect(copies.Load(first, "town", "east")).toBe(true);
		expect(first.Selected).toBe("Torch");
		expect(first.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });
		expect(first.Write()).not.toContain("town");
		expect(first.Undo()).toContain("undone");
		expect(first.Undo()).toBe("Lamp undone");
		expect(first.Selected).toBe("Lamp");
		expect(first.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });
		expect(copies.Load(first, "town", "west")).toBe(true);
		expect(first.Selected).toBe("Eye");
		expect(first.Address()).toEqual({ LocationId: "town", InstanceId: "west", LocalId: "camera" });
		expect(copies.Load(first, "town", "missing")).toBe(false);
		expect(first.Placement()).toEqual({ LocationId: "town", InstanceId: "west" });
		expect(copies.Load(first, "town", "east")).toBe(true);
		expect(first.Selected).toBe("Torch");
		expect(first.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });
		first.Select("Legacy");
		expect(first.Address()).toBeNull();
		expect(first.Placement()).toEqual({ LocationId: "town", InstanceId: "east" });
		expect(first.SelectLocal("lamp")).toBe(true);
		first.ClearPlacement();
		expect(first.Address()).toEqual({ LocalId: "lamp" });
		expect(first.Placement()).toBeNull();
		expect(copies.Outline("town", "east")?.[1]?.Name).toBe("Torch");
		expect(first.BindPlacement(" town", "east")).toBe(false);
		expect(first.BindPlacement("town", "east")).toBe(true);

		expect(first.SelectLocal("lamp")).toBe(true);
		expect(first.Duplicate()).toContain("duplicated");
		expect(first.Address()).toBeNull();
		expect(first.Placement()).toEqual({ LocationId: "town", InstanceId: "east" });
	});

	it("keeps the current address when a replacement placement is invalid", () => {
		const session = new CSSceneEditorSession(Manifest);
		expect(session.BindPlacement("town", "east")).toBe(true);
		expect(session.BindPlacement("", "west")).toBe(false);
		expect(session.BindPlacement("town", "")).toBe(false);
		expect(session.BindPlacement("town", " west")).toBe(false);
		expect(session.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });

		session.Select("");
		expect(session.PlaceInWorld("new")).toBe("Select an entity first.");
		session.Select("Legacy");
		expect(session.PlaceInWorld("")).toBe("That address needs an explicit id.");
	});
});
