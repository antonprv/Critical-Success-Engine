// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { OpenSceneDocument, SceneDocument, type SceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";

type OpenSceneResult = Awaited<ReturnType<typeof OpenSceneDocument>>;

/** Owns the active scene document and ignores superseded open operations. */
export class EditorSceneDocuments {
	private _current: SceneDocument | null = null;
	private _request = 0;

	public get Current(): SceneDocument | null { return this._current; }

	public Switch(file?: SceneFile): void {
		this._request++;
		this._current = file ? new SceneDocument(file) : null;
	}

	public async Open(path: string, opening: () => void, accept: (result: OpenSceneResult) => void): Promise<void> {
		const request = ++this._request;
		opening();
		const result = await OpenSceneDocument(path);
		if (request === this._request) accept(result);
	}
}
