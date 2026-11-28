// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenSceneDocument, CSSceneDocument, SceneDocument, type FSceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import { ReadSceneDocument, SaveSceneDocument } from "../../../Modules/SceneEdit/Source/SceneStore";
import { ReadMapPreview, SaveMapPreview } from "../../../Modules/SceneEdit/Source/MapPreviewStore";
import { PatchMapSceneSource, ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { BuildViewportMarks } from "../../../Modules/SceneEdit/Source/ViewportMarks";
import { BuildInspectorRows } from "../../../Modules/SceneEdit/Source/InspectorRows";
import { CSSceneEditorSession, EditorSession } from "../../../Modules/SceneEdit/Source/Session";
import { CSSceneHistory, SceneHistory } from "../../../Modules/SceneEdit/Source/SceneHistory";

afterEach(() => vi.unstubAllGlobals());

describe("scene document storage", () => {
	it("uses canonical document, history and session constructors", () => {
		expect(SceneDocument).toBe(CSSceneDocument);
		expect(SceneHistory).toBe(CSSceneHistory);
		expect(EditorSession).toBe(CSSceneEditorSession);
		expect(CSSceneDocument.name).toBe("CSSceneDocument");
		expect(CSSceneHistory.name).toBe("CSSceneHistory");
		expect(CSSceneEditorSession.name).toBe("CSSceneEditorSession");
	});

	it("keeps a saved preview after an invalid replacement and rejects a redirected Saved directory", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-preview-"));
		const unrelated = mkdtempSync(join(tmpdir(), "cse-preview-other-"));
		const map = JSON.stringify({ version: 1, id: "training", name: "Training", description: "", entities: [] });
		const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfoAAAAASUVORK5CYII=";
		try {
			expect(ReadMapPreview(root, map)).toBeUndefined();
			expect(SaveMapPreview(root, map, png)).toBe(true);
			expect(ReadMapPreview(root, map)).toBe(png);
			expect(SaveMapPreview(root, map, "data:image/png;base64,bad")).toBe(false);
			expect(ReadMapPreview(root, map)).toBe(png);
			expect(ReadMapPreview(unrelated, map)).toBeUndefined();
			symlinkSync(join(root, "Saved"), join(unrelated, "Saved"), "junction");
			expect(ReadMapPreview(unrelated, map)).toBeUndefined();
			expect(SaveMapPreview(unrelated, map, png)).toBe(false);
			expect(readdirSync(join(root, "Saved/MapPreviews"))).toHaveLength(1);
		} finally {
			rmSync(unrelated, { recursive: true, force: true });
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("renders a map mesh at the runtime origin when the position is omitted", () => {
		const scene = ReadMapSceneSource(JSON.stringify({
			version: 1, id: "origin", name: "Origin", description: "",
			entities: [
				{ localEntityId: "mesh", name: "Mesh", components: [{ type: "CMesh", props: {} }] },
				{ localEntityId: "group", name: "Group", components: [] },
			],
		}));
		if ("Error" in scene) throw new Error(scene.Error);
		expect(BuildViewportMarks(scene.Entities)).toEqual([
			expect.objectContaining({ Name: "Mesh", X: 0, Y: 0, Z: 0, Shape: { Kind: "Box", Size: [1, 1, 1] } }),
		]);
	});

	it("uses the authored mesh and material in the map viewport", () => {
		const source = JSON.stringify({
			version: 1, id: "preview", name: "Preview", description: "", coordinateVersion: 2,
			entities: [{
				name: "Colored sphere", localEntityId: "sphere", position: [0, 1, 2],
				components: [{ type: "CMesh", props: { Preset: "Sphere" } },
					{ type: "CMaterial", props: { Color: [0.3, 0.5, 0.7] } }],
			}],
		});
		const scene = ReadMapSceneSource(source);
		if ("Error" in scene) throw new Error(scene.Error);
		expect(BuildInspectorRows(scene.Entities[0]!, new Map(), "", "")).toEqual(expect.arrayContaining([
			expect.objectContaining({ Declared: "MeshRenderer.Preset", Kind: "mesh-preset", Text: "Sphere" }),
			expect.objectContaining({ Declared: "MeshRenderer.Model", Kind: "mesh-model", Editable: true }),
			expect.objectContaining({ Declared: "CMaterial.Color", Kind: "material-color", Text: "[0.3,0.5,0.7]" }),
		]));
		expect(BuildViewportMarks(scene.Entities)).toMatchObject([{
			Name: "Colored sphere", X: 0, Y: 2, Z: -1,
			Shape: { Kind: "Sphere", Diameter: 1 }, Color: [0.3, 0.5, 0.7],
		}]);
		const session = new CSSceneEditorSession(scene);
		expect(session.Edit("CMaterial.Color", "[2,0,0]")).toBe("Choose a valid material color.");
		expect(session.Edit("MeshRenderer.Model", "Content/Models/Prop.glb")).toContain(".gltf");
		session.Edit("CMaterial.Color", "[1,0,0]");
		session.Edit("MeshRenderer.Preset", "Box");
		expect(session.Marks()).toMatchObject([{ Shape: { Kind: "Box" }, Color: [1, 0, 0] }]);
		session.Edit("MeshRenderer.Model", "Content/Models/Prop.gltf");
		expect(session.Marks()).toMatchObject([{ Model: { RootUrl: "Content/Models/", Filename: "Prop.gltf" } }]);
		const saved = PatchMapSceneSource(source, session.Scene.Entities);
		if ("Error" in saved) throw new Error(saved.Error);
		expect(JSON.parse(saved.Text).entities[0].components[0]).toEqual({
			type: "MeshRenderer", props: { Preset: "Box", Model: "Content/Models/Prop.gltf" },
		});
	});

	it("edits a JSON map through the scene store and retains runtime metadata", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-map-store-"));
		const path = "Content/Maps/Training.csemap";
		const source = {
			version: 1, id: "training", name: "Training", description: "",
			coordinateVersion: 2, gravity: [0, 0, -20], input: "Training",
			entities: [{
				localEntityId: "prop", name: "Prop", position: [0, 2, 3], tags: ["target"],
				components: [{ type: "Material", props: { Color: [1, 0, 0] } }],
			}],
		};
		try {
			mkdirSync(join(root, "Content/Maps"), { recursive: true });
			const original = JSON.stringify(source);
			const absolutePath = join(root, path);
			writeFileSync(absolutePath, original);
			expect(ReadSceneDocument(root, path)).toMatchObject({
				Path: path, Text: original, Entities: [{
					LocalId: "prop", Name: "Prop", Position: [0, 3, -2],
					Components: [{ Type: "Material", Props: { Color: [1, 0, 0] } }],
				}],
			});
			const file = ReadSceneDocument(root, path);
			if ("Error" in file) throw new Error(file.Error);
			expect(SaveSceneDocument(root, path, original, file.Entities)).toHaveProperty("Text", original);
			file.Entities[0]!.Name = "Marker";
			file.Entities[0]!.Components[0]!.Props.Color = [0, 1, 0];
			file.Entities.push({ Name: "Empty", Components: [] });
			expect(SaveSceneDocument(root, path, original, file.Entities)).toHaveProperty("Text");
			const edited = readFileSync(absolutePath, "utf8");
			expect(JSON.parse(edited)).toEqual({
				...source, entities: [{
					...source.entities[0], name: "Marker",
					components: [{ type: "Material", props: { Color: [0, 1, 0] } }],
				}, { localEntityId: expect.any(String), name: "Empty", components: [] }],
			});
			expect(SaveSceneDocument(root, path, original, file.Entities)).toMatchObject({ Code: "conflict" });
			expect(SaveSceneDocument(root, path, edited, [{ Name: "", Components: [] }])).toMatchObject({ Code: "invalid" });
			expect(readFileSync(absolutePath, "utf8")).toBe(edited);
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	it("rejects TypeScript scenes at the map store without modifying them", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-scene-"));
		try {
			mkdirSync(join(root, "Source/Scenes"), { recursive: true });
			const path = "Source/Scenes/A.ts";
			const source = 'export const scene = Ent("A", []);';
			writeFileSync(join(root, path), source);
			expect(ReadSceneDocument(root, path)).toMatchObject({ Code: "denied" });
			expect(SaveSceneDocument(root, path, source, [])).toMatchObject({ Code: "denied" });
			expect(readFileSync(join(root, path), "utf8")).toBe(source);
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	it("keeps edits made during a save dirty and keeps the previous source version after failure", async () => {
		const file: FSceneFile = { Path: "Source/Scenes/A.ts", Text: "original", Entities: [{ Name: "A", Components: [], Position: [0, 1, 0] }] };
		const document = new CSSceneDocument(file);
		const entities = [{ Position: [0, 1, 0] as [number, number, number], Components: [], Name: "A" }];
		expect(document.Changed(entities)).toBe(false);
		entities[0]!.Position[0] = 3;
		const bodies: Record<string, unknown>[] = [];
		let finish!: (response: Response) => void;
		vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
			bodies.push(JSON.parse(init.body as string));
			return new Promise<Response>((resolve) => { finish = resolve; });
		}));
		const pending = document.Save(entities);
		expect(await document.Save(entities)).toContain("still saving");
		entities[0]!.Position[0] = 4;
		finish(Response.json({ Path: file.Path, Text: "saved3" }));
		expect(await pending).toBe(`Saved ${file.Path}`);
		expect(document.Text).toBe("saved3");
		expect(document.Changed(entities)).toBe(true);
		const refused = document.Save(entities);
		finish(Response.json({ Error: "The file changed on disk." }, { status: 409 }));
		expect(await refused).toContain("changed on disk");
		expect(document.Text).toBe("saved3");
		expect(bodies.map((body) => body.Expected)).toEqual(["original", "saved3"]);
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
		expect(await document.Save(entities)).toContain("changes are still open");
	});

	it("reports open failures and returns an exact source snapshot on success", async () => {
		const file: FSceneFile = { Path: "Source/Scenes/A.ts", Text: "source", Entities: [] };
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(file)));
		expect(await OpenSceneDocument(file.Path)).toEqual(file);
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ Error: "Bad scene" }, { status: 422 })));
		expect(await OpenSceneDocument()).toEqual({ Error: "Bad scene" });
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
		expect(await OpenSceneDocument()).toEqual({ Error: "The scene could not be opened." });
	});
});
