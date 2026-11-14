// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FolderRecord {
	Id: string;
	Path: string;
	Color: string;
}

/** Folder color stored by a stable id. Rename and move keep the id. Copy mints a new one. */
export class FolderIndex {
	private _next = 1;
	private readonly _rows: FolderRecord[] = [];

	public Rows(): readonly FolderRecord[] { return this._rows.map((row) => ({ ...row })); }

	public Color(path: string): string {
		return this._rows.find((row) => row.Path === path)?.Color ?? "";
	}

	/** Gives the folder a color. The id is created once and then reused. */
	public Set(path: string, color: string): FolderRecord | { Error: string } {
		const refused = Refuse(path);
		if (refused) return refused;
		const found = this._rows.find((row) => row.Path === path);
		if (found) {
			found.Color = color;
			return { ...found };
		}
		const created = { Id: `folder-${this._next}`, Path: path, Color: color };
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

	/** Moves the record onto a new path without changing its id. */
	public Move(from: string, to: string): boolean {
		if (Refuse(to) || this._rows.some((row) => row.Path === to)) return false;
		const found = this._rows.find((row) => row.Path === from);
		if (!found) return false;
		found.Path = to;
		return true;
	}

	/** Copies the color onto a new path with a new id. */
	public Copy(from: string, to: string): FolderRecord | { Error: string } {
		const found = this._rows.find((row) => row.Path === from);
		if (!found) return { Error: "That folder has no color." };
		return this.Set(to, found.Color);
	}
}

function Refuse(path: string): { Error: string } | null {
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.includes("..")) return { Error: "That path is not allowed." };
	return null;
}
