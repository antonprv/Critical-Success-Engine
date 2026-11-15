// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FileEntry { Path: string; Id: string; Label?: string; }

export interface FileNode {
	Path: string;
	Label: string;
	File?: FileEntry;
	Children: FileNode[];
}

export function BuildFileTree(files: readonly FileEntry[], folders: readonly string[] = []): FileNode[] {
	const root: FileNode[] = [];
	const index = new Map<string, FileNode>();
	function Folder(path: string): FileNode[] {
		if (!path) return root;
		const existing = index.get(path);
		if (existing) return existing.Children;
		const slash = path.lastIndexOf("/");
		const node: FileNode = { Path: path, Label: path.slice(slash + 1), Children: [] };
		Folder(slash < 0 ? "" : path.slice(0, slash)).push(node);
		index.set(path, node);
		return node.Children;
	}
	for (const path of folders) Folder(path.replace(/\\/g, "/").replace(/\/$/, ""));
	for (const file of files) {
		const path = file.Path.replace(/\\/g, "/");
		const slash = path.lastIndexOf("/");
		Folder(slash < 0 ? "" : path.slice(0, slash)).push({
			Path: path, Label: file.Label ?? path.slice(slash + 1), File: file, Children: [],
		});
	}
	function Sort(nodes: FileNode[]): FileNode[] {
		nodes.sort((a, b) => Number(Boolean(a.File)) - Number(Boolean(b.File)) || a.Label.localeCompare(b.Label));
		for (const node of nodes) Sort(node.Children);
		return nodes;
	}
	return Sort(root);
}
