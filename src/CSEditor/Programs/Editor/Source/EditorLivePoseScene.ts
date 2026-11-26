// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { MatchLivePoses, ReadLiveSnapshot, type LiveSceneEntity } from "../../../Modules/SceneEdit/Source/LivePoses";
import { ReadManifestId } from "../../../Modules/SceneEdit/Source/SceneSource";
import { ReadSceneSource } from "../../../Modules/SceneEdit/Source/SceneSource";
import { ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { ReadMapDocument } from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";

function ReadSceneId(text: string): string | null {
	if (!text.trimStart().startsWith("{")) return ReadManifestId(text);
	try { return ReadMapDocument(text).id; }
	catch { return null; }
}

/** Captures the authored entity order once for each preview. */
export class EditorLivePoseScene {
	private _scene: { Id: string; Order: LiveSceneEntity[] } | null = null;

	public Remember(text: string | undefined): void {
		if (this._scene || text === undefined) return;
		const id = ReadSceneId(text);
		const read = text.trimStart().startsWith("{") ? ReadMapSceneSource(text) : ReadSceneSource(text);
		if (!id || "Error" in read) return;
		this._scene = {
			Id: id,
			Order: read.Entities.map((entity) => ({
				Name: entity.Name,
				...(entity.LocalId ? { LocalId: entity.LocalId } : {}),
			})),
		};
	}

	/** Undefined keeps the current overlay. Null removes an unmatched overlay. */
	public Match(snapshot: unknown, text: string | undefined): ReturnType<typeof MatchLivePoses> | undefined {
		if (snapshot === null) return undefined;
		this.Remember(text);
		const currentId = text === undefined ? null : ReadSceneId(text);
		const parsed = ReadLiveSnapshot(snapshot);
		const scene = this._scene;
		return parsed && scene && currentId === scene.Id
			? MatchLivePoses(parsed, scene.Id, scene.Order)
			: null;
	}

	public Reset(): void { this._scene = null; }
}
