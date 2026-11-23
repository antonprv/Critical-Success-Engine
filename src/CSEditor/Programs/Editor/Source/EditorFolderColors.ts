// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FolderIndex, FolderSnapshot } from "../../../Modules/ContentBrowser/Source/Folders";
import { LoadFolderStore, SaveFolderStore } from "../../../Modules/ContentBrowser/Source/ProjectClient";

/** Updates folder colors and restores the previous index when saving fails. */
export class EditorFolderColors {
	public constructor(
		private readonly _folders: FolderIndex,
		private readonly _status: (text: string) => void,
		private readonly _refresh: () => void,
	) {}

	/** Stores a folder color and writes the project metadata. A file cannot take a color. */
	public async ColorFolder(payload: string): Promise<void> {
		let path = "";
		let color = "";
		try {
			const parsed = JSON.parse(payload) as { Path?: unknown; Color?: unknown; };
			path = typeof parsed.Path === "string" ? parsed.Path : "";
			color = typeof parsed.Color === "string" ? parsed.Color : "";
		} catch {
			this._status("Select a folder first.");
			return;
		}
		if (!path.endsWith("/")) {
			this._status(path ? "Color applies to a folder." : "Select a folder first.");
			return;
		}
		const before = this._folders.Snapshot();
		const saved = this._folders.Set(path, color);
		if ("Error" in saved) {
			this._status(saved.Error);
			return;
		}
		const stored = await this.PersistFolders(before);
		if (!stored) return;
		this._refresh();
		this._status(path);
	}

	/** Clears a folder color, keeps its id, and writes the project metadata. */
	public async ResetFolderColor(path: string): Promise<void> {
		const before = this._folders.Snapshot();
		if (!path || !this._folders.Reset(path)) {
			this._status("Select a folder first.");
			return;
		}
		const stored = await this.PersistFolders(before);
		if (!stored) return;
		this._refresh();
		this._status("Color reset");
	}

	/** Reads saved folder ids. A missing file leaves the index empty. */
	public async LoadFolders(): Promise<void> {
		const read = await LoadFolderStore();
		if ("Error" in read) {
			this._status(read.Error);
			return;
		}
		this._folders.Load(read.Store);
		this._refresh();
	}

	private async PersistFolders(before: FolderSnapshot): Promise<boolean> {
		const stored = await SaveFolderStore(this._folders.Snapshot());
		if ("Error" in stored) {
			this._folders.Load(before);
			this._refresh();
			this._status(stored.Error);
			return false;
		}
		return true;
	}
}
