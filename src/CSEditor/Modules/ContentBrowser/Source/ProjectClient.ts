// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FolderRead, StoredFolders } from "./ProjectStore";

/** The browser asks the editor host to write. A failed response does not invent a file. */
export async function SaveNewFile(path: string, text: string): Promise<{ Path: string; } | { Error: string; }> {
	return Post("/cse-create", { Path: path, Text: text });
}

export async function SaveNewFolder(path: string): Promise<{ Path: string; } | { Error: string; }> {
	return Post("/cse-create", { Path: path, Folder: true });
}
export function RenameEntry(path: string, name: string): Promise<{ Path: string; } | { Error: string; }> {
	return Post("/cse-rename", { Path: path, Name: name });
}

export async function ImportModel(path: string, file: File): Promise<{ Path: string; } | { Error: string; }> {
	try {
		const response = await fetch(`/cse-import?path=${encodeURIComponent(path)}`, { method: "POST", body: file });
		const result = await response.json() as { Path?: unknown; Error?: unknown; };
		return response.ok && typeof result.Path === "string" ? { Path: result.Path }
			: { Error: typeof result.Error === "string" ? result.Error : "The model could not be imported." };
	} catch { return { Error: "The model could not be imported." }; }
}

export async function LoadFolderStore(): Promise<FolderRead> {
	try {
		const response = await fetch("/cse-folders");
		const parsed = await response.json() as { Error?: unknown; Next?: unknown; Folders?: unknown; };
		if (!response.ok) {
			return { Error: typeof parsed.Error === "string" ? parsed.Error : "The folder list could not be read.", Code: "io" };
		}
		return { Store: parsed as StoredFolders };
	} catch {
		return { Error: "The folder list could not be read.", Code: "io" };
	}
}

export async function SaveFolderStore(store: StoredFolders): Promise<{ Error: string; } | { Path: string; }> {
	return Post("/cse-folders", store);
}

async function Post(url: string, body: unknown): Promise<{ Path: string; } | { Error: string; }> {
	try {
		const response = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		const parsed = await response.json() as { Path?: unknown; Error?: unknown; };
		if (!response.ok || typeof parsed.Path !== "string") {
			return { Error: typeof parsed.Error === "string" ? parsed.Error : "The file was not written." };
		}
		return { Path: parsed.Path };
	} catch {
		return { Error: "The file was not written." };
	}
}
