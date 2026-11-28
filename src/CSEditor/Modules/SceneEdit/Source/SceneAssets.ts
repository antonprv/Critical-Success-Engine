// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadScene } from "./SceneText";
import type { CSSceneEditorSession } from "./Session";

/** One entity row from a scene that is not open. */
export interface FSceneOutlineEntity {
	Name: string;
	LocalId?: string;
}

/** Shared scene text, addressed by scene id. An instance copy is stored elsewhere. */
export class CSSceneAssetStore {
	private readonly _text = new Map<string, string>();

	public Put(sceneId: string, text: string): boolean {
		if (!SceneId(sceneId) || !ReadScene(text).Scene) return false;
		this._text.set(sceneId, text);
		return true;
	}

	public Text(sceneId: string): string | null {
		return this._text.get(sceneId) ?? null;
	}

	/** Names and explicit ids of a shared scene that is not open. */
	public Outline(sceneId: string): FSceneOutlineEntity[] | null {
		const text = this._text.get(sceneId);
		if (text === undefined) return null;
		const read = ReadScene(text);
		if (!read.Scene) return null;
		return read.Scene.Entities.map((entity) => ({
			Name: entity.Name,
			...(entity.LocalId ? { LocalId: entity.LocalId } : {}),
		}));
	}

	/** Loads the shared scene and clears any instance placement on the session. */
	public Open(session: CSSceneEditorSession, sceneId: string): boolean {
		const text = this._text.get(sceneId);
		if (text === undefined) return false;
		return session.OpenText(text);
	}

	/** Stores the open session only when it is editing the shared scene. */
	public Save(session: CSSceneEditorSession, sceneId: string): boolean {
		if (!SceneId(sceneId) || session.Placement()) return false;
		const text = session.Write();
		if (!ReadScene(text).Scene) return false;
		this._text.set(sceneId, text);
		return true;
	}
}

function SceneId(sceneId: string): boolean {
	return sceneId.length > 0 && sceneId.trim() === sceneId;
}

/** @deprecated Use CSSceneAssetStore. */
export { CSSceneAssetStore as SceneAssets };

/** @deprecated Use FSceneOutlineEntity. */
export type { FSceneOutlineEntity as OutlineEntity };
