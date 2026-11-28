// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { rmdirSync, statSync, unlinkSync } from "node:fs";
import { InspectModelImport } from "./ModelImport";
import { CreateContentAsset, CreateNewFolder, InsideProject, type FProjectWriteResult } from "./ProjectStore";

export interface FModelBundleFile { Path: string; Bytes: Uint8Array; }

/** Creates a new asset folder or removes only files and directories created by this call. */
export function ImportModelBundle(root: string, target: string, modelName: string, files: readonly FModelBundleFile[]): FProjectWriteResult {
	if (!target.startsWith("Content/") || !target.endsWith("/") || !/^[^\\/]+\.(gltf|glb)$/i.test(modelName)) return { Error: "Choose a Content folder and a model.", Code: "denied" };
	const byPath = new Map<string, FModelBundleFile>();
	for (const file of files) {
		const key = file.Path.toLowerCase();
		if (byPath.has(key)) return { Error: "The selected files have duplicate names.", Code: "denied" };
		byPath.set(key, file);
	}
	const model = byPath.get(modelName.toLowerCase());
	if (!model || model.Path !== modelName) return { Error: "The model file is missing.", Code: "denied" };
	const inspected = InspectModelImport(modelName, model.Bytes);
	if ("Error" in inspected) return { Error: inspected.Error, Code: "denied" };
	const wanted = [modelName, ...inspected.Dependencies];
	if (new Set(wanted.map((path) => path.toLowerCase())).size !== wanted.length) return { Error: "The model has conflicting resource names.", Code: "denied" };
	const selected = wanted.map((path) => byPath.get(path.toLowerCase()));
	if (selected.some((file, index) => !file || file.Path !== wanted[index])) return { Error: "A model resource is missing.", Code: "denied" };
	const folder = `${target}${modelName.replace(/\.(gltf|glb)$/i, "")}/`;
	const created: { Path: string; Device: number; Inode: number; Size: number; Modified: number; }[] = [], directories: string[] = [];
	const fail = (result: FProjectWriteResult): FProjectWriteResult => {
		let incomplete = false;
		for (const file of created.reverse()) {
			const full = InsideProject(root, file.Path);
			if (!full) { incomplete = true; continue; }
			try {
				const stat = statSync(full);
				if (stat.dev === file.Device && stat.ino === file.Inode && stat.size === file.Size && stat.mtimeMs === file.Modified) unlinkSync(full);
				else incomplete = true;
			} catch { incomplete = true; }
		}
		for (const path of directories.reverse()) {
			const full = InsideProject(root, path);
			if (!full) { incomplete = true; continue; }
			try { rmdirSync(full); } catch { incomplete = true; }
		}
		return incomplete ? { Error: `Import failed; some files in ${folder} could not be removed.`, Code: "io" } : result;
	};
	const made = CreateNewFolder(root, folder);
	if ("Error" in made) return made;
	directories.push(folder);
	for (const file of selected) {
		const parts = file!.Path.split("/");
		let parent = folder;
		for (const part of parts.slice(0, -1)) {
			parent += `${part}/`;
			if (directories.includes(parent)) continue;
			const dir = CreateNewFolder(root, parent);
			if ("Error" in dir) return fail(dir);
			directories.push(parent);
		}
		const path = folder + file!.Path;
		const written = CreateContentAsset(root, path, file!.Bytes);
		if ("Error" in written) return fail(written);
		const full = InsideProject(root, path);
		if (!full) return fail({ Error: "The imported file could not be verified.", Code: "io" });
		try {
			const stat = statSync(full);
			created.push({ Path: path, Device: stat.dev, Inode: stat.ino, Size: stat.size, Modified: stat.mtimeMs });
		} catch { return fail({ Error: "The imported file could not be verified.", Code: "io" }); }
	}
	return { Path: folder + modelName };
}

/** @deprecated Use FModelBundleFile. */
export type { FModelBundleFile as BundleFile };
