// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSceneHistoryStep } from "./SceneHistory";
import { ReadScene, type FTextScene } from "./SceneText";

interface FSceneSnapshotHistory {
	Undo: readonly FSceneHistoryStep[];
	Redo: readonly FSceneHistoryStep[];
}

interface FSceneSessionSnapshot extends FSceneSnapshotHistory {
	Scene: FTextScene;
	SelectedLocalId: string | undefined;
	SelectedName: string | undefined;
}

export function WriteSessionSnapshot(
	text: string, localId: string | null, name: string, history: FSceneSnapshotHistory,
): string {
	return JSON.stringify({ Text: text, SelectedLocalId: localId, SelectedName: name, ...history });
}

export function ReadSessionSnapshot(serialized: string): FSceneSessionSnapshot | undefined {
	let parsed: unknown;
	try { parsed = JSON.parse(serialized); }
	catch { return undefined; }
	if (parsed === null || typeof parsed !== "object") return undefined;

	const { Text, SelectedLocalId, SelectedName, Undo, Redo } = parsed as Record<string, unknown>;
	if (typeof Text !== "string" || !Array.isArray(Undo) || !Array.isArray(Redo)) return undefined;
	const { Scene } = ReadScene(Text);
	if (!Scene) return undefined;

	return {
		Scene,
		SelectedLocalId: typeof SelectedLocalId === "string" ? SelectedLocalId : undefined,
		SelectedName: typeof SelectedName === "string" ? SelectedName : undefined,
		Undo: Undo as FSceneHistoryStep[],
		Redo: Redo as FSceneHistoryStep[],
	};
}
