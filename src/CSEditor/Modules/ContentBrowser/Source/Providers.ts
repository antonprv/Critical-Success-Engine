// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Where a browser entry lives. A library entry is never written. */
export type FContentBrowserRoot = "source" | "content" | "library";

export interface FContentBrowserEntry {
	Path: string;
	Root: FContentBrowserRoot;
	ReadOnly: boolean;
}

/** Classifies a project-relative path. Traversal and an unknown root are refused. */
export function ClassifyEntry(path: string): FContentBrowserEntry | { Error: string } {
	const normal = path.replaceAll("\\", "/");
	if (!normal || normal.startsWith("/") || normal.includes("..")) return { Error: "That path is not allowed." };
	const root = normal.startsWith("Source/") ? "source"
		: normal.startsWith("Content/") ? "content"
			: normal.startsWith("Library/") ? "library"
				: "";
	if (!root) return { Error: "That path is not in Source, Content, or a library." };
	return { Path: normal, Root: root, ReadOnly: root === "library" };
}

/** @deprecated Use FContentBrowserRoot. */
export type { FContentBrowserRoot as BrowserRoot };

/** @deprecated Use FContentBrowserEntry. */
export type { FContentBrowserEntry as BrowserEntry };
