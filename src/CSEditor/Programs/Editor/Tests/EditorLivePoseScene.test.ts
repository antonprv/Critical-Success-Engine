// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import * as MapDocument from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";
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

it("validates an unchanged authored document only once and invalidates on change and reset", () => {
	const scene = new EditorLivePoseScene();
	const text = JSON.stringify({ version: 1, id: "arena", name: "Arena", description: "", entities: [] });
	const snapshot = { sceneId: "arena", entities: [] };
	const parse = vi.spyOn(MapDocument, "ReadMapDocument");
	try {
		scene.Remember(text);
		expect(scene.Match(snapshot, text)).toEqual([]);
		expect(scene.Match(snapshot, text)).toEqual([]);
		expect(parse).toHaveBeenCalledTimes(1);
		const different = text.replace('"arena"', '"other"');
		expect(scene.Match(snapshot, different)).toBeNull();
		expect(scene.Match(snapshot, different)).toBeNull();
		expect(parse).toHaveBeenCalledTimes(2);
		expect(scene.Match(snapshot, "{")).toBeNull();
		expect(scene.Match(snapshot, "{")).toBeNull();
		expect(parse).toHaveBeenCalledTimes(3);
		scene.Reset();
		expect(scene.Match(snapshot, text)).toEqual([]);
		expect(parse).toHaveBeenCalledTimes(4);
	} finally { parse.mockRestore(); }
});

it("validates identity-only snapshots without fabricating transforms", () => {
	const scene = new EditorLivePoseScene();
	const text = JSON.stringify({ version: 1, id: "arena", name: "Arena", description: "", entities: [{ localEntityId: "lamp", name: "Lamp", components: [] }] });
	const snapshot = { sceneId: "arena", membershipOnly: true, entities: [{ sourceIndex: 0, localEntityId: "lamp" }] };
	expect(scene.MatchMembership(snapshot, text)).toEqual([{ Name: "Lamp" }]);
	expect(scene.MatchMembership(snapshot, undefined)).toBeNull();
	expect(scene.MatchMembership(snapshot, text)).toEqual([{ Name: "Lamp" }]);
	expect(scene.Match(snapshot, text)).toBeNull();
	expect(scene.MatchMembership({ ...snapshot, entities: [] }, text)).toEqual([]);
	expect(scene.MatchMembership({ ...snapshot, entities: [{ sourceIndex: 0, localEntityId: "other" }] }, text)).toBeNull();
	expect(scene.MatchMembership({ ...snapshot, entities: [...snapshot.entities, ...snapshot.entities] }, text)).toBeNull();
	expect(scene.MatchMembership({ ...snapshot, sceneId: "other" }, text)).toBeNull();
	expect(scene.MatchMembership({ ...snapshot, sceneMismatch: true }, text)).toBeNull();
	expect(scene.MatchMembership(snapshot, text.replace('"arena"', '"other"'))).toBeNull();
	expect(scene.MatchMembership(null, text)).toBeUndefined();
});

it("acknowledges only verified membership revisions and rejects stale compact replies", () => {
	const scene = new EditorLivePoseScene();
	const text = JSON.stringify({ version: 1, id: "arena", name: "Arena", description: "", entities: [{ localEntityId: "lamp", name: "Lamp", components: [] }] });
	const full = { sceneId: "arena", membershipOnly: true, membershipRevision: "r1", entities: [{ sourceIndex: 0, localEntityId: "lamp" }] };
	const unchanged = { ...full, membershipUnchanged: true, entities: [] };
	expect(scene.KnownMembershipRevision).toBe("");
	expect(scene.MatchMembership(unchanged, text)).toBeNull();
	expect(scene.MatchMembership(full, text)).toEqual([{ Name: "Lamp" }]);
	expect(scene.KnownMembershipRevision).toBe("r1");
	expect(scene.MatchMembership(unchanged, text)).toBeUndefined();
	expect(scene.MatchMembership(null, text)).toBeUndefined();
	expect(scene.KnownMembershipRevision).toBe("r1");
	expect(scene.MatchMembership({ ...unchanged, membershipRevision: "other" }, text)).toBeNull();
	expect(scene.KnownMembershipRevision).toBe("");
	expect(scene.MatchMembership(full, text)).toEqual([{ Name: "Lamp" }]);
	expect(scene.MatchMembership(unchanged, text.replace('"arena"', '"other"'))).toBeNull();
	expect(scene.KnownMembershipRevision).toBe("");
	expect(scene.MatchMembership(full, text)).toEqual([{ Name: "Lamp" }]);
	scene.Match({ sceneId: "arena", entities: [] }, text);
	expect(scene.KnownMembershipRevision).toBe("");
	expect(scene.MatchMembership(unchanged, text)).toBeNull();
	expect(scene.MatchMembership(full, text)).toEqual([{ Name: "Lamp" }]);
	scene.Reset();
	expect(scene.KnownMembershipRevision).toBe("");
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
