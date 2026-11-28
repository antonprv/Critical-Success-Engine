// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { ImportModel, ImportModelFolder } from "../../../Modules/ContentBrowser/Source/ProjectClient";
import { EditorModelImports } from "../Source/EditorModelImports";

vi.mock("../../../Modules/ContentBrowser/Source/ProjectClient", () => ({
	ImportModel: vi.fn(),
	ImportModelFolder: vi.fn(),
}));

it("uses the canonical model import constructor", async () => {
	const api = await import("../Source/EditorModelImports");
	expect(api.EditorModelImports).toBe(api.CSEditorModelImports);
	expect(api.CSEditorModelImports.name).toBe("CSEditorModelImports");
});

it("validates import payloads and publishes only successful writes", async () => {
	const content = ["Content/existing.glb"];
	const status = vi.fn();
	const refresh = vi.fn();
	const imports = new EditorModelImports(() => content, status, refresh);
	const model = new File(["model"], "piece.glb");
	const folder = "Content/";
	for (const input of [null, { Folder: folder }, { Folder: "Source/", File: model }, { Folder: "Content/sub", File: model }]) {
		await imports.ImportBrowserItem(input);
		expect(status).toHaveBeenLastCalledWith("Choose a Content folder and a model.");
	}
	for (const input of [null, { Folder: "Source/", Files: [] }, { Folder: "Content/sub", Files: [] }, { Folder: folder }, { Folder: folder, Files: ["bad"] }]) {
		await imports.ImportModelFolder(input);
		expect(status).toHaveBeenLastCalledWith("Choose a Content folder and a model folder.");
	}
	expect(ImportModel).not.toHaveBeenCalled();
	expect(ImportModelFolder).not.toHaveBeenCalled();

	const single = { Folder: folder, File: model };
	const bundle = { Folder: folder, Files: [model] };
	vi.mocked(ImportModel).mockResolvedValueOnce({ Error: "Write failed" });
	vi.mocked(ImportModelFolder).mockResolvedValueOnce({ Error: "Bundle failed" });
	await imports.ImportBrowserItem(single);
	expect(status).toHaveBeenLastCalledWith("Write failed");
	await imports.ImportModelFolder(bundle);
	expect(status).toHaveBeenLastCalledWith("Bundle failed");
	expect(refresh).not.toHaveBeenCalled();

	vi.mocked(ImportModel).mockResolvedValue({ Path: "Content/piece.glb" });
	await imports.ImportBrowserItem(single);
	await imports.ImportBrowserItem(single);
	vi.mocked(ImportModelFolder).mockResolvedValue({ Path: "Content/bundle/", Files: ["Content/piece.glb", "Content/bundle/mesh.gltf"] });
	await imports.ImportModelFolder(bundle);
	expect(content).toEqual(["Content/existing.glb", "Content/piece.glb", "Content/bundle/mesh.gltf"]);
	expect(refresh).toHaveBeenCalledTimes(3);
	expect(status).toHaveBeenLastCalledWith("Imported Content/bundle/");
});
