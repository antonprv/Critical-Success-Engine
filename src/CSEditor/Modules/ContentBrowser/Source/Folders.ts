// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export const FolderPalette = ["Gold", "Blue", "Green", "Red"] as const;
export type FContentFolderColor = (typeof FolderPalette)[number];

export interface FContentFolderRecord {
	Id: string;
	Path: string;
	Color: string;
}

export interface FContentFolderSnapshot {
	Next: number;
	Folders: FContentFolderRecord[];
}

/** Folder color stored by a stable id. The snapshot is what the project saves. */
export class CSContentFolderIndex {
	private _next = 1;
	private _rows: FContentFolderRecord[] = [];

	public Rows(): readonly FContentFolderRecord[] { return this._rows.map((row) => ({ ...row })); }

	public Snapshot(): FContentFolderSnapshot {
		return { Next: this._next, Folders: this.Rows().map((row) => ({ ...row })) };
	}

	/** Replaces the index. An unreadable snapshot leaves the current rows alone. */
	public Load(snapshot: FContentFolderSnapshot): boolean {
		if (!snapshot || typeof snapshot.Next !== "number" || !Array.isArray(snapshot.Folders)) return false;
		this._next = Math.max(1, snapshot.Next);
		this._rows = snapshot.Folders.map((row) => ({ Id: row.Id, Path: row.Path, Color: row.Color }));
		return true;
	}

	public Color(path: string): string {
		return this._rows.find((row) => row.Path === path)?.Color ?? "";
	}

	/** Colors a folder. A file path and an unknown color are refused. */
	public Set(path: string, color: string): FContentFolderRecord | { Error: string } {
		const normal = FolderPath(path);
		if (!normal) return { Error: "That path is not allowed." };
		if (!normal.endsWith("/")) return { Error: "Color applies to a folder." };
		if (color !== "" && !FolderPalette.includes(color as FContentFolderColor)) return { Error: "Choose a folder color." };
		const found = this._rows.find((row) => row.Path === normal);
		if (found) {
			found.Color = color;
			return { ...found };
		}
		const created = { Id: `folder-${this._next}`, Path: normal, Color: color };
		this._next += 1;
		this._rows.push(created);
		return { ...created };
	}

	/** Clears the color and keeps the same id. */
	public Reset(path: string): boolean {
		const found = this._rows.find((row) => row.Path === path);
		if (!found) return false;
		found.Color = "";
		return true;
	}

	/**
	 * Moves a folder and every recorded descendant.
	 * Nothing changes when the destination is already used.
	 */
	public Move(from: string, to: string): boolean {
		const source = FolderPath(from);
		const target = FolderPath(to);
		if (!source || !target || !source.endsWith("/") || !target.endsWith("/")) return false;
		if (target.startsWith(source)) return false;
		const moving = this._rows.filter((row) => row.Path === source || row.Path.startsWith(source));
		if (moving.length === 0) return false;
		const next = moving.map((row) => target + row.Path.slice(source.length));
		const stays = this._rows.filter((row) => !moving.includes(row));
		if (next.some((path) => stays.some((row) => row.Path === path))) return false;
		for (const row of moving) row.Path = target + row.Path.slice(source.length);
		return true;
	}

	/** Copies a color onto a free path with a new id. An occupied path is not changed. */
	public Copy(from: string, to: string): FContentFolderRecord | { Error: string } {
		const target = FolderPath(to);
		if (!target) return { Error: "That path is not allowed." };
		if (this._rows.some((row) => row.Path === target)) return { Error: "That folder is already there." };
		const found = this._rows.find((row) => row.Path === from);
		if (!found) return { Error: "That folder has no color." };
		return this.Set(target, found.Color);
	}
}

function FolderPath(path: string): string | null {
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.includes("..")) return null;
	return normal;
}

/** @deprecated Use CSContentFolderIndex. */
export { CSContentFolderIndex as FolderIndex };

/** @deprecated Use FContentFolderColor. */
export type { FContentFolderColor as FolderColor };

/** @deprecated Use FContentFolderRecord. */
export type { FContentFolderRecord as FolderRecord };

/** @deprecated Use FContentFolderSnapshot. */
export type { FContentFolderSnapshot as FolderSnapshot };
