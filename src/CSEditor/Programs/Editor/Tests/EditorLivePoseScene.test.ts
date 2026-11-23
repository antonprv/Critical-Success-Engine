// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { EditorLivePoseScene } from "../Source/EditorLivePoseScene";

it("matches only the captured scene until reset", () => {
	const scene = new EditorLivePoseScene();
	const text = 'export const scene = { id: "first", entities: [Ent("Lamp", [])] };';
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
