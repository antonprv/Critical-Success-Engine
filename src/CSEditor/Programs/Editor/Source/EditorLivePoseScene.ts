// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { MatchLivePoses, ReadLiveSnapshot, type FLiveSceneEntity } from "../../../Modules/SceneEdit/Source/LivePoses";
import { ReadMapDocument, type FMapDocument } from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";

function ReadScene(text: string): FMapDocument | null {
	try { return ReadMapDocument(text); }
	catch { return null; }
}

/** Captures the authored entity order once for each preview. */
export class CSEditorLivePoseScene {
	private _scene: { Id: string; Order: FLiveSceneEntity[] } | null = null;

	public get ExpectedSceneId(): string | undefined { return this._scene?.Id; }

	public Remember(text: string | undefined): void {
		if (this._scene || text === undefined) return;
		const map = ReadScene(text);
		if (!map) return;
		this._scene = {
			Id: map.id,
			Order: map.entities.map(({ name, localEntityId }) => ({ Name: name, LocalId: localEntityId })),
		};
	}

	/** Undefined keeps the current overlay. Null removes an unmatched overlay. */
	public Match(snapshot: unknown, text: string | undefined): ReturnType<typeof MatchLivePoses> | undefined {
		if (snapshot === null) return undefined;
		this.Remember(text);
		const currentId = text === undefined ? null : ReadScene(text)?.id;
		const parsed = ReadLiveSnapshot(snapshot);
		const scene = this._scene;
		return parsed && scene && currentId === scene.Id
			? MatchLivePoses(parsed, scene.Id, scene.Order)
			: null;
	}

	public Reset(): void { this._scene = null; }
}

/** @deprecated Use CSEditorLivePoseScene. */
export { CSEditorLivePoseScene as EditorLivePoseScene };
