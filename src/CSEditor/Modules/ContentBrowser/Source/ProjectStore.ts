// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { FolderPalette } from "./Folders";

export interface FStoredContentFolders {
	Next: number;
	Folders: { Id: string; Path: string; Color: string; }[];
}

export type FProjectWriteErrorCode = "denied" | "conflict" | "io";

export type FProjectWriteResult = { Path: string; } | { Error: string; Code: FProjectWriteErrorCode; };

export type FContentFolderReadResult = { Store: FStoredContentFolders; } | { Error: string; Code: "damaged" | "io"; };

const Meta = ".editor/folders.json";

/** A project-relative path that cannot leave the project root. */
export function InsideProject(root: string, path: string): string | null {
	const relativePath = RelativePath(path);
	if (!relativePath) return null;
	const placed = Place(root, relativePath);
	return placed ? placed.full : null;
}

/** Creates a file only when that path is free. An existing file is left unchanged. */
export function CreateNewFile(root: string, path: string, text: string): FProjectWriteResult {
	const relativePath = RelativePath(path);
	if (!relativePath || relativePath.endsWith("/")) return Denied();
	if (!relativePath.startsWith("Source/") && !relativePath.startsWith("Content/")) return Denied();
	const placed = Place(root, relativePath, "provider");
	if (!placed) return Denied();
	if (existsSync(placed.full)) return Conflict();
	const parent = dirname(placed.full);
	if (!existsSync(parent) || !statSync(parent).isDirectory()) return { Error: "Create the parent folder first.", Code: "denied" };
	try {
		writeFileSync(placed.full, text, { encoding: "utf8", flag: "wx" });
	} catch (error) {
		return IoOrConflict(error);
	}
	return { Path: relativePath };
}

/** Creates one folder under Source or Content. A folder that already exists is left unchanged. */
export function CreateNewFolder(root: string, path: string): FProjectWriteResult {
	const relativePath = RelativePath(path.endsWith("/") ? path : `${path}/`);
	if (!relativePath) return Denied();
	if (relativePath !== "Source/" && relativePath !== "Content/" && !relativePath.startsWith("Source/") && !relativePath.startsWith("Content/")) return Denied();
	const placed = Place(root, relativePath, "provider");
	if (!placed) return Denied();
	if (existsSync(placed.full)) return Conflict();
	const parent = dirname(placed.full);
	if (!existsSync(parent) || !statSync(parent).isDirectory()) return { Error: "Create the parent folder first.", Code: "denied" };
	try { mkdirSync(placed.full); }
	catch (error) { return IoOrConflict(error); }
	return { Path: relativePath };
}

export function ReadProjectText(root: string, path: string): string | null {
	const full = InsideProject(root, path);
	if (!full || !existsSync(full)) return null;
	try {
		if (statSync(full).isDirectory()) return null;
		return readFileSync(full, "utf8");
	} catch {
		return null;
	}
}

/** Reads a Content asset without following a link outside the Content provider. */
export function ReadContentAsset(root: string, path: string): Buffer | null {
	const relativePath = RelativePath(path);
	if (!relativePath?.startsWith("Content/") || relativePath.endsWith("/")) return null;
	try {
		const rootReal = realpathSync(root);
		const contentPath = resolve(rootReal, "Content");
		const content = realpathSync(contentPath);
		const placed = Place(rootReal, relativePath);
		if (content.toLowerCase() !== contentPath.toLowerCase() || !placed || !Within(content, placed.full) || !statSync(placed.full).isFile()) return null;
		return readFileSync(placed.full);
	} catch { return null; }
}

/** Creates one Content asset without replacing an existing file. */
export function CreateContentAsset(root: string, path: string, bytes: Uint8Array): FProjectWriteResult {
	const relativePath = RelativePath(path);
	if (!relativePath?.startsWith("Content/") || relativePath.endsWith("/")) return Denied();
	try {
		const rootReal = realpathSync(root);
		const contentPath = resolve(rootReal, "Content");
		const content = realpathSync(contentPath);
		const placed = Place(rootReal, relativePath, "provider");
		if (content.toLowerCase() !== contentPath.toLowerCase() || !placed || !Within(content, placed.full)) return Denied();
		if (!statSync(dirname(placed.full)).isDirectory()) return Denied();
		writeFileSync(placed.full, bytes, { flag: "wx" });
		return { Path: relativePath };
	} catch (error) { return IoOrConflict(error); }
}

/** Renames a project entry in its current directory. */
export function RenameProjectEntry(root: string, path: string, name: string): FProjectWriteResult {
	const source = RelativePath(path);
	if (!source || !/^(Content|Source)\/.+/.test(source)) return Denied();
	if (!name || name.trim() !== name || name.startsWith(".") || /[<>:"/\\|?*\x00-\x1f]/.test(name)
		|| name.endsWith(".") || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return Denied();
	const folder = source.endsWith("/");
	const target = source.slice(0, source.lastIndexOf("/", source.length - (folder ? 2 : 1)) + 1) + name + (folder ? "/" : "");
	if (source === target) return { Path: source };
	const from = Place(root, source, "provider");
	const to = Place(root, target, "provider");
	if (!from || !to) return Denied();
	const destination = resolve(dirname(from.full), name);
	try {
		const original = lstatSync(resolve(root, source));
		if (original.isSymbolicLink() || original.isDirectory() !== folder) return Denied();
		const caseOnly = process.platform === "win32" && source.toLowerCase() === target.toLowerCase();
		if (existsSync(destination) && !caseOnly) return Conflict();
		const colors = folder ? ReadFolderStore(root) : undefined;
		if (colors && "Error" in colors) return { Error: colors.Error, Code: "io" };
		const moved = colors?.Store.Folders.filter((row) => row.Path.startsWith(source)) ?? [];
		renameSync(from.full, destination);
		if (colors && moved.length) {
			for (const row of moved) row.Path = target + row.Path.slice(source.length);
			const saved = WriteFolderStore(root, colors.Store);
			if ("Error" in saved) {
				renameSync(destination, from.full);
				return saved;
			}
		}
		return { Path: target };
	} catch (error) { return IoOrConflict(error); }
}

/** Saves an existing project document only if its last read text still matches. */
export function WriteProjectText(root: string, path: string, text: string, expected: string): FProjectWriteResult {
	const relativePath = RelativePath(path);
	if (!relativePath || relativePath.endsWith("/")) return Denied();
	if (!relativePath.startsWith("Source/") && !relativePath.startsWith("Content/")) return Denied();
	const placed = Place(root, relativePath, "provider");
	if (!placed) return Denied();
	const temporary = `${placed.full}.${randomUUID()}.tmp`;
	try {
		if (!statSync(placed.full).isFile()) return Denied();
		if (readFileSync(placed.full, "utf8") !== expected) {
			return { Error: "The file changed on disk. Reopen it before saving.", Code: "conflict" };
		}
		writeFileSync(temporary, text, { encoding: "utf8", flag: "wx" });
		renameSync(temporary, placed.full);
		return { Path: relativePath };
	} catch {
		return { Error: "The file could not be saved. Your changes are still open.", Code: "io" };
	} finally {
		if (existsSync(temporary)) unlinkSync(temporary);
	}
}

/** A missing metadata file is an empty list. A damaged file is left on disk. */
export function ReadFolderStore(root: string): FContentFolderReadResult {
	const placed = Place(root, Meta, "meta");
	if (!placed) return { Error: "The folder list could not be read.", Code: "io" };
	if (!existsSync(placed.full)) return { Store: { Next: 1, Folders: [] } };
	let text = "";
	try { text = readFileSync(placed.full, "utf8"); }
	catch { return { Error: "The folder list could not be read.", Code: "io" }; }
	let parsed: unknown;
	try { parsed = JSON.parse(text); }
	catch { return { Error: "The folder list is damaged.", Code: "damaged" }; }
	const store = ValidateFolderStore(parsed);
	if ("Error" in store) return { Error: "The folder list is damaged.", Code: "damaged" };
	return { Store: store };
}

export function WriteFolderStore(root: string, store: unknown): FProjectWriteResult {
	const checked = ValidateFolderStore(store);
	if ("Error" in checked) return { Error: "The folder list is damaged.", Code: "denied" };
	const placed = Place(root, Meta, "meta");
	if (!placed) return { Error: "That path is not allowed.", Code: "denied" };
	try {
		const editor = dirname(placed.full);
		if (!existsSync(editor)) mkdirSync(editor);
		writeFileSync(placed.full, JSON.stringify(checked), "utf8");
	} catch {
		return { Error: "The folder colors could not be saved.", Code: "io" };
	}
	return { Path: Meta };
}

/** Accepts a folder snapshot. Anything else is damaged and must not replace the file. */
export function ValidateFolderStore(store: unknown): FStoredContentFolders | { Error: string; } {
	if (!store || typeof store !== "object") return { Error: "The folder list is damaged." };
	const next = (store as { Next?: unknown; }).Next;
	const folders = (store as { Folders?: unknown; }).Folders;
	if (typeof next !== "number" || !Number.isInteger(next) || next < 1) return { Error: "The folder list is damaged." };
	if (!Array.isArray(folders)) return { Error: "The folder list is damaged." };
	const ids = new Set<string>();
	const paths = new Set<string>();
	const rows: FStoredContentFolders["Folders"] = [];
	for (const row of folders) {
		if (!row || typeof row !== "object") return { Error: "The folder list is damaged." };
		const id = (row as { Id?: unknown; }).Id;
		const path = (row as { Path?: unknown; }).Path;
		const color = (row as { Color?: unknown; }).Color;
		if (typeof id !== "string" || !/^folder-\d+$/.test(id) || ids.has(id)) return { Error: "The folder list is damaged." };
		const normal = typeof path === "string" ? RelativePath(path) : null;
		if (!normal || !normal.endsWith("/") || (!normal.startsWith("Source/") && !normal.startsWith("Content/")) || paths.has(normal)) {
			return { Error: "The folder list is damaged." };
		}
		if (typeof color !== "string" || (color !== "" && !FolderPalette.includes(color as (typeof FolderPalette)[number]))) {
			return { Error: "The folder list is damaged." };
		}
		const number = Number(id.slice("folder-".length));
		if (number >= next) return { Error: "The folder list is damaged." };
		ids.add(id);
		paths.add(normal);
		rows.push({ Id: id, Path: normal, Color: color });
	}
	return { Next: next, Folders: rows };
}

function RelativePath(path: string): string | null {
	if (typeof path !== "string") return null;
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.startsWith("//") || /^[A-Za-z]:/.test(normal)) return null;
	const folder = normal.endsWith("/");
	const parts = normal.split("/").filter((part, index, all) => !(folder && index === all.length - 1 && part === ""));
	if (parts.length === 0 || parts.some((part) => part === "" || part === "." || part === "..")) return null;
	return parts.join("/") + (folder ? "/" : "");
}

function Place(root: string, relativePath: string, purpose: "read" | "provider" | "meta" = "read"): { full: string; } | null {
	let rootReal = "";
	try { rootReal = realpathSync(root); }
	catch { return null; }
	const full = resolve(rootReal, ...relativePath.split("/").filter((part) => part.length > 0));
	const ancestor = NearestExisting(full);
	if (!ancestor) return null;
	let ancestorReal = "";
	try { ancestorReal = realpathSync(ancestor); }
	catch { return null; }
	const rest = relative(ancestor, full);
	if (rest.startsWith("..") || isAbsolute(rest)) return null;
	const joined = resolve(ancestorReal, rest);
	if (!Within(rootReal, ancestorReal) || !Within(rootReal, joined)) return null;
	if (purpose === "read") return { full: joined };
	if (purpose === "meta") return MetaTarget(rootReal, joined);
	if (!UnderProvider(rootReal, joined, relativePath)) return null;
	return { full: joined };
}

/** A Source or Content junction into Library still sits inside the project. The write must stay in that provider. */
function UnderProvider(rootReal: string, joined: string, relativePath: string): boolean {
	const library = RealChild(rootReal, "Library");
	if (library && Within(library, joined)) return false;
	const source = RealChild(rootReal, "Source");
	const content = RealChild(rootReal, "Content");
	if ((source && Within(source, joined)) || (content && Within(content, joined))) return true;
	const name = relativePath.endsWith("/") ? relativePath.slice(0, -1) : relativePath;
	return (name === "Source" || name === "Content") && dirname(joined).toLowerCase() === rootReal.toLowerCase();
}

function MetaTarget(rootReal: string, joined: string): { full: string; } | null {
	const editor = resolve(rootReal, ".editor");
	if (existsSync(editor)) {
		try {
			if (realpathSync(editor).toLowerCase() !== editor.toLowerCase()) return null;
		} catch {
			return null;
		}
	}
	const rel = relative(rootReal, joined).replaceAll("\\", "/");
	if (rel.toLowerCase() !== ".editor/folders.json") return null;
	if (existsSync(joined)) {
		try {
			const fileRel = relative(rootReal, realpathSync(joined)).replaceAll("\\", "/");
			if (fileRel.toLowerCase() !== ".editor/folders.json") return null;
		} catch {
			return null;
		}
	}
	return { full: joined };
}

function RealChild(rootReal: string, name: string): string | null {
	const dir = resolve(rootReal, name);
	if (!existsSync(dir)) return null;
	try { return realpathSync(dir); }
	catch { return null; }
}

function NearestExisting(full: string): string | null {
	let cursor = full;
	while (!existsSync(cursor)) {
		const parent = dirname(cursor);
		if (parent === cursor) return null;
		cursor = parent;
	}
	try {
		if (lstatSync(cursor).isSymbolicLink() || isJunction(cursor)) return cursor;
	} catch {
		return null;
	}
	return cursor;
}

function isJunction(full: string): boolean {
	try { return Boolean(lstatSync(full).isSymbolicLink()); }
	catch { return false; }
}

function Within(rootReal: string, candidate: string): boolean {
	const rootKey = rootReal.toLowerCase();
	const candidateKey = candidate.toLowerCase();
	const boundary = rootKey.endsWith(sep) ? rootKey : rootKey + sep;
	return candidateKey === rootKey || candidateKey.startsWith(boundary);
}

function Denied(): FProjectWriteResult {
	return { Error: "That path is not allowed.", Code: "denied" };
}

function Conflict(): FProjectWriteResult {
	return { Error: "That name is already in the project.", Code: "conflict" };
}

function IoOrConflict(error: unknown): FProjectWriteResult {
	const code = (error as { code?: string; }).code;
	if (code === "EEXIST") return Conflict();
	const name = code ? ` (${code})` : "";
	return { Error: `The file could not be written${name}.`, Code: "io" };
}

export { Meta as FolderStorePath };

/** @deprecated Use FStoredContentFolders. */
export type { FStoredContentFolders as StoredFolders };

/** @deprecated Use FContentFolderReadResult. */
export type { FContentFolderReadResult as FolderRead };

/** @deprecated Use FProjectWriteErrorCode. */
export type { FProjectWriteErrorCode as WriteCode };

/** @deprecated Use FProjectWriteResult. */
export type { FProjectWriteResult as WriteResult };
