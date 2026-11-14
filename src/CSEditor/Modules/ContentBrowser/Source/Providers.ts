// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Where a browser entry lives. A library entry is never written. */
export type BrowserRoot = "source" | "content" | "library";

export interface BrowserEntry {
	Path: string;
	Root: BrowserRoot;
	ReadOnly: boolean;
}

/** Classifies a project-relative path. Traversal and an unknown root are refused. */
export function ClassifyEntry(path: string): BrowserEntry | { Error: string } {
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.includes("..")) return { Error: "That path is not allowed." };
	const root = normal.startsWith("Source/") ? "source"
		: normal.startsWith("Content/") ? "content"
			: normal.startsWith("Library/") ? "library"
				: "";
	if (!root) return { Error: "That path is not in Source, Content, or a library." };
	return { Path: normal, Root: root, ReadOnly: root === "library" };
}
