// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSContentFolderIndex, FContentFolderSnapshot } from "../../../Modules/ContentBrowser/Source/Folders";
import { LoadFolderStore, SaveFolderStore } from "../../../Modules/ContentBrowser/Source/ProjectClient";

/** Updates folder colors and restores the previous index when saving fails. */
export class CSEditorFolderColors {
	private _projectRevision = 0;
	private _metadataQueue: Promise<void> = Promise.resolve();

	public constructor(
		private readonly _folders: CSContentFolderIndex,
		private readonly _status: (text: string) => void,
		private readonly _refresh: () => void,
	) {}

	public ResetProject(): void {
		this._projectRevision++;
		this._metadataQueue = Promise.resolve();
		this._folders.Load({ Next: 1, Folders: [] });
	}

	/** Folder renames move the same metadata in the host, so they share its queue. */
	public RunFolderRename(rename: () => Promise<void>): Promise<void> {
		return this.EnqueueMetadataInternal(rename);
	}

	/** Registers a confirmed folder after any older metadata rollback has finished. */
	public RegisterCreatedFolder(path: string): Promise<void> {
		return this.EnqueueMetadataInternal(() => { this._folders.Set(path, ""); });
	}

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
		await this.EnqueueMetadataInternal(async () => {
			const before = this._folders.Snapshot();
			const saved = this._folders.Set(path, color);
			if ("Error" in saved) {
				this._status(saved.Error);
				return;
			}
			await this.PersistFoldersInternal(before, path);
		});
	}

	/** Clears a folder color, keeps its id, and writes the project metadata. */
	public async ResetFolderColor(path: string): Promise<void> {
		await this.EnqueueMetadataInternal(async () => {
			const before = this._folders.Snapshot();
			if (!path || !this._folders.Reset(path)) {
				this._status("Select a folder first.");
				return;
			}
			await this.PersistFoldersInternal(before, "Color reset");
		});
	}

	/** Reads saved folder ids. A missing file leaves the index empty. */
	public LoadFolders(): Promise<void> {
		return this.EnqueueMetadataInternal(async () => {
			const revision = this._projectRevision;
			const read = await LoadFolderStore();
			if (revision !== this._projectRevision) return;
			if ("Error" in read) {
				this._status(read.Error);
				return;
			}
			this._folders.Load(read.Store);
			this._refresh();
		});
	}

	private EnqueueMetadataInternal(command: () => void | Promise<void>): Promise<void> {
		const revision = this._projectRevision;
		const run = async (): Promise<void> => {
			if (revision === this._projectRevision) await command();
		};
		const queued = this._metadataQueue.then(run, run);
		this._metadataQueue = queued;
		return queued;
	}

	private async PersistFoldersInternal(before: FContentFolderSnapshot, success: string): Promise<void> {
		const revision = this._projectRevision;
		const stored = await SaveFolderStore(this._folders.Snapshot());
		if (revision !== this._projectRevision) return;
		if ("Error" in stored) this._folders.Load(before);
		this._refresh();
		this._status("Error" in stored ? stored.Error : success);
	}
}

/** @deprecated Use CSEditorFolderColors. */
export { CSEditorFolderColors as EditorFolderColors };
