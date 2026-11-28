// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FContentFolderReadResult, FStoredContentFolders } from "./ProjectStore";
import { InspectModelImport } from "./ModelImport";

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

/** Imports one model and the resources beneath it from a selected folder. */
export async function ImportModelFolder(folder: string, files: readonly File[]): Promise<{ Path: string; Files: string[]; } | { Error: string; }> {
	try {
		if (files.length > 512 || files.reduce((total, file) => total + file.size, 0) > 64 * 1024 * 1024) return { Error: "The selected folder is too large." };
		const models = files.filter((file) => /\.(gltf|glb)$/i.test(file.name));
		if (models.length !== 1) return { Error: "Choose a folder containing one glTF or GLB model." };
		const model = models[0]!;
		const sourcePath = model.webkitRelativePath;
		if (!sourcePath || !sourcePath.endsWith(model.name)) return { Error: "Choose a model folder." };
		const prefix = sourcePath.slice(0, -model.name.length);
		const modelBytes = new Uint8Array(await model.arrayBuffer());
		const inspected = InspectModelImport(model.name, modelBytes);
		if ("Error" in inspected) return inspected;
		const selected = [model.name, ...inspected.Dependencies].map((path) => files.find((file) => file.webkitRelativePath === prefix + path));
		if (selected.some((file) => !file)) return { Error: "A model resource is missing from the selected folder." };
		const encoded = await Promise.all(selected.map(async (file, index) => {
			const bytes = index === 0 ? modelBytes : new Uint8Array(await file!.arrayBuffer());
			let binary = "";
			for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
			return { Path: index === 0 ? model.name : inspected.Dependencies[index - 1]!, Data: btoa(binary) };
		}));
		const response = await fetch("/cse-import-bundle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ Folder: folder, Model: model.name, Files: encoded }) });
		const result = await response.json() as { Path?: unknown; Error?: unknown; };
		if (!response.ok || typeof result.Path !== "string") return { Error: typeof result.Error === "string" ? result.Error : "The model could not be imported." };
		const base = result.Path.slice(0, -model.name.length);
		return { Path: result.Path, Files: encoded.map((file) => base + file.Path) };
	} catch { return { Error: "The model files could not be read." }; }
}

export async function LoadFolderStore(): Promise<FContentFolderReadResult> {
	try {
		const response = await fetch("/cse-folders");
		const parsed = await response.json() as { Error?: unknown; Next?: unknown; Folders?: unknown; };
		if (!response.ok) {
			return { Error: typeof parsed.Error === "string" ? parsed.Error : "The folder list could not be read.", Code: "io" };
		}
		return { Store: parsed as FStoredContentFolders };
	} catch {
		return { Error: "The folder list could not be read.", Code: "io" };
	}
}

export async function SaveFolderStore(store: FStoredContentFolders): Promise<{ Error: string; } | { Path: string; }> {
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
