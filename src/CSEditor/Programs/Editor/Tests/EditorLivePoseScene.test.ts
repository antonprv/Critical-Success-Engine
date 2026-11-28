// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { EditorLivePoseScene } from "../Source/EditorLivePoseScene";

it("uses the canonical live pose scene constructor", async () => {
	const api = await import("../Source/EditorLivePoseScene");
	expect(api.EditorLivePoseScene).toBe(api.CSEditorLivePoseScene);
	expect(api.CSEditorLivePoseScene.name).toBe("CSEditorLivePoseScene");
});

it("matches only the captured scene until reset", () => {
	const scene = new EditorLivePoseScene();
	const text = JSON.stringify({ version: 1, id: "first", name: "First", description: "", entities: [{ localEntityId: "lamp", name: "Lamp", components: [] }] });
	const next = text.replace('"first"', '"second"');
	const snapshot = { sceneId: "first", entities: [] };

	expect(scene.Match(snapshot, undefined)).toBeNull();
	expect(scene.Match(snapshot, 'export const scene = { id: "first" };')).toBeNull();
	expect(scene.Match(snapshot, text)).toEqual([]);
	expect(scene.Match(snapshot, next)).toBeNull();
	expect(scene.Match(null, next)).toBeUndefined();
	scene.Reset();
	expect(scene.Match({ ...snapshot, sceneId: "second" }, next)).toEqual([]);
});

it("matches authored map poses by their saved entity IDs", () => {
	const scene = new EditorLivePoseScene();
	const text = JSON.stringify({
		version: 1, id: "arena", name: "Arena", description: "",
		entities: [{ localEntityId: "lamp-1", name: "Lamp", components: [] }],
	});
	const sample = { sourceIndex: 0, localEntityId: "lamp-1", pose: [0, 0, 0, 0, 0, 0, 1] };
	const snapshot = { sceneId: "arena", entities: [sample] };

	expect(scene.Match(snapshot, "{")).toBeNull();
	expect(scene.Match(snapshot, text)).toEqual([
		{ Name: "Lamp", Position: [0, 0, 0], Rotation: [0, 0, 0, 1] },
	]);
	expect(scene.Match({ ...snapshot, entities: [{ ...sample, localEntityId: "other" }] }, text)).toBeNull();
});
