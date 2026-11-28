// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { ApplyLiveMarks, MatchLivePoses, type FLivePoseSnapshot } from "../../../Modules/SceneEdit/Source/LivePoses";
import { ReadManifestId } from "../../../Modules/SceneEdit/Source/SceneSource";
import type { FViewportMark } from "../../../Modules/SceneEdit/Source/EditorViewport";

const saved = [{ Name: "Lamp", LocalId: "lamp" }, { Name: "Box" }];

function Snapshot(entities: FLivePoseSnapshot["entities"], sceneId = "axes"): FLivePoseSnapshot {
	return { sceneId, entities };
}

describe("live pose snapshots", () => {
	it("reads one literal scene id and refuses an unverifiable manifest", () => {
		const source = `export const scene = { id: "axes", entities: [Ent("Lamp", [], { localEntityId: "lamp" })] };`;
		expect(ReadManifestId(source)).toBe("axes");
		expect(ReadManifestId(`export const scene = { entities: [] };`)).toBeNull();
		expect(ReadManifestId(`export const scene = { id: name, entities: [] };`)).toBeNull();
		expect(ReadManifestId(`const a = { id: "a", entities: [] }; const b = { id: "b", entities: [] };`)).toBeNull();
	});

	it("maps Blender poses through the saved order and rejects a different scene or identity", () => {
		const matched = MatchLivePoses(Snapshot([
			{ sourceIndex: 0, localEntityId: "lamp", pose: [2, 4, 3, 0, 0, 0, 1] },
			{ sourceIndex: 1, pose: [5, 6, 7, 0, 1, 0, 0] },
		]), "axes", saved);
		expect(matched).toEqual([
			{ Name: "Lamp", Position: [2, 3, -4], Rotation: [0, 0, 0, 1] },
			{ Name: "Box", Position: [5, 7, -6], Rotation: [0, 0, -1, 0] },
		]);
		expect(MatchLivePoses(Snapshot([
			{ sourceIndex: 1, pose: [0, 0, 0, 0, 0, 0, 1] },
		]), "axes", saved)).toEqual([
			{ Name: "Box", Position: [0, 0, 0], Rotation: [0, 0, 0, 1] },
		]);
		expect(MatchLivePoses(null, "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([]), "", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([], "other"), "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([
			{ sourceIndex: 0, localEntityId: "moved", pose: [0, 0, 0, 0, 0, 0, 1] },
		]), "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([
			{ sourceIndex: 0, pose: [0, 0, 0, 0, 0, 0, 1] },
		]), "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([
			{ sourceIndex: 1, pose: [0, 0, 0, 0, 0, 0, 1] },
			{ sourceIndex: 0, localEntityId: "lamp", pose: [0, 0, 0, 0, 0, 0, 1] },
		]), "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([
			{ sourceIndex: 0, localEntityId: "lamp", pose: [0, 0, 0, 0, 0, 0] },
		]), "axes", saved)).toBeNull();
		expect(MatchLivePoses(Snapshot([]), "axes", saved)).toEqual([]);
	});

	it("overlays only the verified names and leaves the other marks in place", () => {
		const marks: FViewportMark[] = [
			{ Name: "Lamp", X: 1, Y: 2, Z: 3 },
			{ Name: "Box", X: 4, Y: 5, Z: 6, Parent: "Lamp" },
		];
		const posed = ApplyLiveMarks(marks, [
			{ Name: "Box", Position: [8, 9, 10], Rotation: [0, 0, 0, 1] },
		]);
		expect(posed[0]).toEqual(marks[0]);
		expect(posed[1]).toMatchObject({ X: 8, Y: 9, Z: 10, Rotation: [0, 0, 0, 1], Parent: "Lamp" });
		expect(marks[1]?.X).toBe(4);
		expect(ApplyLiveMarks(marks, [])).toEqual(marks);
		expect(ApplyLiveMarks(marks, null)).toEqual(marks);
		const hidden = ApplyLiveMarks(marks, [
			{ Name: "Box", Position: [8, 9, 10], Rotation: [0, 0, 0, 1] },
		], true);
		expect(hidden.map((mark) => mark.Name)).toEqual(["Box"]);
		expect(hidden[0]).toMatchObject({ X: 8, Y: 9, Z: 10, Parent: "Lamp" });
		expect(ApplyLiveMarks(marks, [], true)).toEqual([]);
		expect(marks).toHaveLength(2);
	});
});
