// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export interface StoredFolders {
	Next: number;
	Folders: { Id: string; Path: string; Color: string; }[];
}

const Meta = ".editor/folders.json";

/** A project-relative path that cannot leave the project root. */
export function InsideProject(root: string, path: string): string | null {
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.includes("..")) return null;
	const full = resolve(root, ...normal.split("/").filter((part) => part.length > 0));
	const base = resolve(root);
	if (full !== base && !full.startsWith(base + sep)) return null;
	return full;
}

/** Creates a file only when that path is free. An existing file is left unchanged. */
export function CreateNewFile(root: string, path: string, text: string): { Path: string; } | { Error: string; } {
	const full = InsideProject(root, path);
	if (!full || path.endsWith("/")) return { Error: "That path is not allowed." };
	if (existsSync(full)) return { Error: "That name is already in the project." };
	const parent = dirname(full);
	if (!existsSync(parent) || !statSync(parent).isDirectory()) return { Error: "Create the parent folder first." };
	try {
		writeFileSync(full, text, { encoding: "utf8", flag: "wx" });
	} catch {
		return { Error: "That name is already in the project." };
	}
	return { Path: path.replaceAll("\\", "/") };
}

/** Creates one folder. A folder that already exists is left unchanged. */
export function CreateNewFolder(root: string, path: string): { Path: string; } | { Error: string; } {
	const normal = path.endsWith("/") ? path : `${path}/`;
	const full = InsideProject(root, normal);
	if (!full) return { Error: "That path is not allowed." };
	if (existsSync(full)) return { Error: "That name is already in the project." };
	const parent = dirname(full);
	if (!existsSync(parent) || !statSync(parent).isDirectory()) return { Error: "Create the parent folder first." };
	try { mkdirSync(full); }
	catch { return { Error: "That name is already in the project." }; }
	return { Path: normal.replaceAll("\\", "/") };
}

export function ReadProjectText(root: string, path: string): string | null {
	const full = InsideProject(root, path);
	if (!full || !existsSync(full) || statSync(full).isDirectory()) return null;
	try { return readFileSync(full, "utf8"); }
	catch { return null; }
}

export function ReadFolderStore(root: string): StoredFolders {
	const full = join(root, ".editor", "folders.json");
	if (!existsSync(full)) return { Next: 1, Folders: [] };
	try {
		const parsed = JSON.parse(readFileSync(full, "utf8")) as StoredFolders;
		if (!parsed || !Array.isArray(parsed.Folders) || typeof parsed.Next !== "number") return { Next: 1, Folders: [] };
		return parsed;
	} catch {
		return { Next: 1, Folders: [] };
	}
}

export function WriteFolderStore(root: string, store: StoredFolders): { Error: string; } | { Path: string; } {
	const folder = join(root, ".editor");
	try {
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "folders.json"), JSON.stringify(store), "utf8");
	} catch {
		return { Error: "The folder colors could not be saved." };
	}
	return { Path: Meta };
}

export { Meta as FolderStorePath };
