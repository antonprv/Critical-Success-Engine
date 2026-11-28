// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DiagnoseImport } from "../../../Modules/ContentBrowser/Source/ImportDiagnostics";
import { ImportModel, ImportModelFolder } from "../../../Modules/ContentBrowser/Source/ProjectClient";

/** Imports models and publishes only the files successfully written. */
export class CSEditorModelImports {
	private _projectVersion = 0;

	public constructor(
		private readonly _content: () => string[],
		private readonly _status: (text: string) => void,
		private readonly _refresh: () => void,
	) {}

	public Invalidate(): void { this._projectVersion++; }

	/** Preserves a selected self-contained model in the chosen Content folder. */
	public async ImportBrowserItem(payload: unknown): Promise<void> {
		if (typeof payload === "string") { this._status(DiagnoseImport(payload).Diagnostic); return; }
		const request = payload as { Folder?: unknown; File?: unknown } | null;
		if (typeof request?.Folder !== "string" || !(request.File instanceof File) || !request.Folder.startsWith("Content/") || !request.Folder.endsWith("/")) {
			this._status("Choose a Content folder and a model."); return;
		}
		const path = request.Folder + request.File.name;
		const version = this._projectVersion;
		this._status("Importing model…");
		const result = await ImportModel(path, request.File);
		if (version !== this._projectVersion) return;
		if ("Error" in result) { this._status(result.Error); return; }
		if (!this._content().includes(result.Path)) this._content().push(result.Path);
		this._refresh();
		this._status(`Imported ${result.Path}`);
	}

	public async ImportModelFolder(payload: unknown): Promise<void> {
		const request = payload as { Folder?: unknown; Files?: unknown } | null;
		if (typeof request?.Folder !== "string" || !request.Folder.startsWith("Content/") || !request.Folder.endsWith("/") || !Array.isArray(request.Files) || !request.Files.every((file) => file instanceof File)) {
			this._status("Choose a Content folder and a model folder."); return;
		}
		const version = this._projectVersion;
		this._status("Importing model…");
		const result = await ImportModelFolder(request.Folder, request.Files);
		if (version !== this._projectVersion) return;
		if ("Error" in result) { this._status(result.Error); return; }
		for (const path of result.Files) if (!this._content().includes(path)) this._content().push(path);
		this._refresh();
		this._status(`Imported ${result.Path}`);
	}
}

/** @deprecated Use CSEditorModelImports. */
export { CSEditorModelImports as EditorModelImports };
