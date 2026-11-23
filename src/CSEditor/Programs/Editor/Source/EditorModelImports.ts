// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DiagnoseImport } from "../../../Modules/ContentBrowser/Source/ImportDiagnostics";
import { ImportModel, ImportModelFolder } from "../../../Modules/ContentBrowser/Source/ProjectClient";

/** Imports models and publishes only the files successfully written. */
export class EditorModelImports {
	public constructor(
		private readonly _content: () => string[],
		private readonly _status: (text: string) => void,
		private readonly _refresh: () => void,
	) {}

	/** Preserves a selected self-contained model in the chosen Content folder. */
	public async ImportBrowserItem(payload: unknown): Promise<void> {
		if (typeof payload === "string") { this._status(DiagnoseImport(payload).Diagnostic); return; }
		const request = payload as { Folder?: unknown; File?: unknown } | null;
		if (typeof request?.Folder !== "string" || !(request.File instanceof File) || !request.Folder.startsWith("Content/") || !request.Folder.endsWith("/")) {
			this._status("Choose a Content folder and a model."); return;
		}
		const path = request.Folder + request.File.name;
		this._status("Importing model…");
		const result = await ImportModel(path, request.File);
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
		this._status("Importing model…");
		const result = await ImportModelFolder(request.Folder, request.Files);
		if ("Error" in result) { this._status(result.Error); return; }
		for (const path of result.Files) if (!this._content().includes(path)) this._content().push(path);
		this._refresh();
		this._status(`Imported ${result.Path}`);
	}
}
