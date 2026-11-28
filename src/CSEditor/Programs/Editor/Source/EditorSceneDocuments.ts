// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { OpenSceneDocument, CSSceneDocument, type FSceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";

type FEditorOpenSceneResult = Awaited<ReturnType<typeof OpenSceneDocument>>;

/** Owns the active scene document and ignores superseded open operations. */
export class CSEditorSceneDocuments {
	private _current: CSSceneDocument | null = null;
	private _request = 0;

	public get Current(): CSSceneDocument | null { return this._current; }

	public Switch(file?: FSceneFile): void {
		this._request++;
		this._current = file ? new CSSceneDocument(file) : null;
	}

	public async Open(path: string, opening: () => void, accept: (result: FEditorOpenSceneResult) => void): Promise<void> {
		const request = ++this._request;
		opening();
		const result = await OpenSceneDocument(path);
		if (request === this._request) accept(result);
	}
}

/** @deprecated Use CSEditorSceneDocuments. */
export { CSEditorSceneDocuments as EditorSceneDocuments };
