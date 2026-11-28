// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

interface IEditorProjectPreviewHost {
	PrepareGamePreview?(file: string): Promise<string>;
}

/** Rejects preview responses after the editor has changed projects. */
export class CSEditorProjectPreview {
	private _file: string | null = null;
	private _version = 0;

	public get File(): string | null { return this._file; }

	public SetProject(file?: string): void {
		this._version++;
		this._file = typeof file === "string" && file.length > 0 ? file : null;
	}

	public async Prepare(host?: IEditorProjectPreviewHost): Promise<string> {
		const file = this._file;
		const version = this._version;
		if (!file) throw new Error("Open a project before starting the game.");
		if (!host?.PrepareGamePreview) throw new Error("Game preview is not available in this host.");
		const url = await host.PrepareGamePreview(file);
		if (this._version !== version) throw new Error("The project changed while the game was starting.");
		return url;
	}
}

/** @deprecated Use CSEditorProjectPreview. */
export { CSEditorProjectPreview as EditorProjectPreview };
