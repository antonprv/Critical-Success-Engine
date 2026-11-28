// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CSLevelSession, LevelSession } from "../../../Modules/SceneEdit/Source/LevelDocument";
import { CSSceneAssetStore, SceneAssets } from "../../../Modules/SceneEdit/Source/SceneAssets";
import { CSSceneCopyStore, SceneCopies } from "../../../Modules/SceneEdit/Source/SceneCopies";
import { CSSceneEditorSession } from "../../../Modules/SceneEdit/Source/Session";

const Manifest = [
	`Ent("Lamp", [Comp("MeshRenderer", {})], { position: [0, 1, 0], localEntityId: "lamp" })`,
	`Ent("Camera", [], { position: [0, 2, 4], localEntityId: "camera" })`,
].join("\n");

function Level(extra = ""): string {
	return JSON.stringify({
		version: 1,
		id: "town",
		instances: [
			{ id: "east", sceneId: "square", position: [1, 2, 3], rotation: [0, 0, 0, 1] },
			{ id: "west", sceneId: "square", position: [0, 0, 0], rotation: [0, 0, 0, 1] },
		],
		...extra ? { note: extra } : {},
	});
}

describe("versioned location documents", () => {
	it("uses the canonical scene store constructors", () => {
		expect(SceneAssets).toBe(CSSceneAssetStore);
		expect(CSSceneAssetStore.name).toBe("CSSceneAssetStore");
		expect(SceneCopies).toBe(CSSceneCopyStore);
		expect(CSSceneCopyStore.name).toBe("CSSceneCopyStore");
	});

	it("uses the canonical level session constructor", () => {
		expect(LevelSession).toBe(CSLevelSession);
		expect(CSLevelSession.name).toBe("CSLevelSession");
	});

	it("keeps a bad file from replacing the open location and binds a stored copy", () => {
		const level = new CSLevelSession();
		expect(level.OpenLevel("{")).toBe(false);
		expect(level.Diagnostic).toBe(".cselevel: invalid JSON");
		expect(level.Document).toBeNull();
		expect(level.OpenLevel(Level())).toBe(true);
		expect(level.Diagnostic).toBe("");
		expect(level.Document?.Instances.map((instance) => instance.SceneId)).toEqual(["square", "square"]);
		expect(level.OpenLevel(JSON.stringify({ version: 2, id: "town", instances: [] }))).toBe(false);
		expect(level.Diagnostic).toBe(".cselevel.version: expected version 1");
		expect(level.Document?.Id).toBe("town");
		expect(level.OpenLevel(Level("kept"))).toBe(false);
		expect(level.Diagnostic).toBe(".cselevel.note: unsupported source field");
		expect(level.SelectInstance("missing")).toBe(false);
		expect(level.Address()).toBeNull();
		expect(level.SelectInstance("east")).toBe(true);
		expect(level.Address()).toEqual({ LocationId: "town", InstanceId: "east" });

		const session = new CSSceneEditorSession(Manifest);
		const copies = new CSSceneCopyStore();
		session.Rename("Torch");
		expect(copies.Unload(session, "town", "east")).toBe(true);
		const live = new CSSceneEditorSession(Manifest);
		expect(level.OpenCopy(copies, live)).toBe(true);
		expect(live.Selected).toBe("Torch");
		expect(live.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });
		expect(live.Write()).not.toContain("town");
		expect(level.OpenCopy(copies, live)).toBe(true);
		level.SelectedInstance = "";
		expect(level.OpenCopy(copies, live)).toBe(false);
		expect(live.Selected).toBe("Torch");

		expect(level.OpenWorld(JSON.stringify({ version: 1, id: "town", instances: [] }))).toBe(false);
		expect(level.Document?.Id).toBe("town");
		expect(level.OpenWorld(JSON.stringify({
			version: 1,
			id: "overworld",
			instances: [],
			levelIds: ["town", "town"],
		}))).toBe(false);
		expect(level.Diagnostic).toContain("duplicate ID");
		expect(level.OpenWorld(JSON.stringify({
			version: 1,
			id: "overworld",
			instances: [{ id: "gate", sceneId: "square", position: [0, 0, 0], rotation: [0, 1, 0, 0] }],
			levelIds: ["town", "cave"],
		}))).toBe(true);
		expect(level.LevelIds()).toEqual(["town", "cave"]);
		expect(level.SelectedInstance).toBe("");
		expect(level.OpenLevel(JSON.stringify({
			version: 1,
			id: "cave",
			instances: [{ id: "pit", sceneId: "square", position: [0, 0, 0], rotation: [1, 0, 0, 0] }],
		}))).toBe(true);
		expect(level.LevelIds()).toEqual([]);
		expect(level.OpenLevel(JSON.stringify({
			version: 1,
			id: "cave",
			instances: [{ id: "pit", sceneId: "square", position: [0, 0, 0], rotation: [1, 0, 0, 0.2] }],
		}))).toBe(false);
		expect(level.Diagnostic).toContain("unit quaternion");
		expect(level.Document?.Id).toBe("cave");
		expect(level.OpenLevel(JSON.stringify({ version: 1, id: "  ", instances: [] }))).toBe(false);
		expect(level.Diagnostic).toContain("nonempty ID");
	});

	it("edits the shared scene without changing a placed copy", () => {
		const level = new CSLevelSession();
		expect(level.OpenLevel(Level())).toBe(true);
		expect(level.SelectInstance("east")).toBe(true);
		const sceneId = level.Document?.Instances.find((instance) => instance.Id === "east")?.SceneId ?? "";
		const assets = new CSSceneAssetStore();
		const shared = [
			`Ent("Lamp", [Comp("MeshRenderer", {})], { position: [0, 1, 0], localEntityId: "lamp" })`,
			`Ent("Camera", [], { position: [0, 2, 4], localEntityId: "camera" })`,
		].join("\n");
		expect(assets.Put(" square", shared)).toBe(false);
		expect(assets.Put(sceneId, "nope")).toBe(false);
		expect(assets.Put(sceneId, shared)).toBe(true);

		const placed = new CSSceneEditorSession(shared);
		expect(placed.Rename("Torch")).toBe("Name set to Torch");
		const copies = new CSSceneCopyStore();
		expect(copies.Unload(placed, "town", "east")).toBe(true);
		const session = new CSSceneEditorSession(shared);
		session.Rename("Temp");
		expect(assets.Open(session, "missing")).toBe(false);
		expect(session.Selected).toBe("Temp");
		expect(session.CanUndo()).toBe(true);
		expect(assets.Open(session, sceneId)).toBe(true);
		expect(session.Selected).toBe("Lamp");
		expect(session.Placement()).toBeNull();
		expect(session.Address()).toEqual({ LocalId: "lamp" });
		expect(session.CanUndo()).toBe(false);
		expect(session.Rename("Lantern")).toBe("Name set to Lantern");
		expect(assets.Save(session, sceneId)).toBe(true);
		expect(copies.Outline("town", "east")?.[0]?.Name).toBe("Torch");
		expect(level.OpenCopy(copies, session)).toBe(true);
		expect(session.Selected).toBe("Torch");
		expect(session.Address()).toEqual({ LocationId: "town", InstanceId: "east", LocalId: "lamp" });
		expect(assets.Save(session, sceneId)).toBe(false);
		expect(assets.Text(sceneId)).toContain("Lantern");
		expect(assets.Text(sceneId)).not.toContain("Torch");
		expect(assets.Open(session, sceneId)).toBe(true);
		expect(session.Selected).toBe("Lantern");
		expect(session.Placement()).toBeNull();
		expect(assets.Put(sceneId, "nope")).toBe(false);
		expect(assets.Text(sceneId)).toContain("Lantern");
	});

	it("lists placed copies and the shared scene without opening either", () => {
		const level = new CSLevelSession();
		expect(level.Outline(new CSSceneCopyStore(), new CSSceneAssetStore())).toBeNull();
		expect(level.OpenLevel(JSON.stringify({
			version: 1,
			id: "town",
			instances: [
				{ id: "east", sceneId: "square", position: [0, 0, 0], rotation: [0, 0, 0, 1] },
				{ id: "west", sceneId: "square", position: [1, 0, 0], rotation: [0, 0, 0, 1] },
				{ id: "pit", sceneId: "cave", position: [0, 1, 0], rotation: [0, 0, 0, 1] },
			],
		}))).toBe(true);
		const shared = `Ent("Lamp", [Comp("MeshRenderer", {})], { position: [0, 1, 0], localEntityId: "lamp" })`;
		const assets = new CSSceneAssetStore();
		expect(assets.Put("square", shared)).toBe(true);
		const copies = new CSSceneCopyStore();
		const session = new CSSceneEditorSession(shared);
		expect(session.Rename("Temp")).toBe("Name set to Temp");
		const listed = level.Outline(copies, assets);
		expect(listed?.map((row) => row.Source)).toEqual(["asset", "asset", "missing"]);
		expect(listed?.[0]?.Entities[0]?.Name).toBe("Lamp");
		expect(session.Selected).toBe("Temp");
		expect(session.CanUndo()).toBe(true);
		expect(level.SelectedInstance).toBe("");

		const placed = new CSSceneEditorSession(shared);
		expect(placed.Rename("Torch")).toBe("Name set to Torch");
		expect(copies.Unload(placed, "town", "east")).toBe(true);
		const overridden = level.Outline(copies, assets);
		expect(overridden?.[0]).toMatchObject({ InstanceId: "east", Source: "copy" });
		expect(overridden?.[0]?.Entities[0]).toEqual({ Name: "Torch", LocalId: "lamp" });
		expect(overridden?.[1]?.Entities[0]?.Name).toBe("Lamp");
		expect(overridden?.[2]?.Entities).toEqual([]);
		expect(session.Selected).toBe("Temp");

		const editor = new CSSceneEditorSession(shared);
		expect(assets.Open(editor, "square")).toBe(true);
		expect(editor.Rename("Lantern")).toBe("Name set to Lantern");
		expect(assets.Save(editor, "square")).toBe(true);
		const after = level.Outline(copies, assets);
		expect(after?.[0]?.Entities[0]?.Name).toBe("Torch");
		expect(after?.[1]?.Entities[0]?.Name).toBe("Lantern");
		expect(session.Selected).toBe("Temp");
		expect(session.Placement()).toBeNull();
	});
});
