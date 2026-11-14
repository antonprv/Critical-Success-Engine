// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadScene } from "./SceneText";
import type { EditorSession } from "./Session";

/** Shared scene text, addressed by scene id. An instance copy is stored elsewhere. */
export class SceneAssets {
	private readonly _text = new Map<string, string>();

	public Put(sceneId: string, text: string): boolean {
		if (!SceneId(sceneId) || !ReadScene(text).Scene) return false;
		this._text.set(sceneId, text);
		return true;
	}

	public Text(sceneId: string): string | null {
		return this._text.get(sceneId) ?? null;
	}

	/** Loads the shared scene and clears any instance placement on the session. */
	public Open(session: EditorSession, sceneId: string): boolean {
		const text = this._text.get(sceneId);
		if (text === undefined) return false;
		return session.OpenText(text);
	}

	/** Stores the open session only when it is editing the shared scene. */
	public Save(session: EditorSession, sceneId: string): boolean {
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
