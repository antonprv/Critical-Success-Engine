// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { RenameEntry } from "../../../Modules/ContentBrowser/Source/ProjectClient";
import { RenameEditorBrowserEntry } from "../Source/EditorBrowserRename";

vi.mock("../../../Modules/ContentBrowser/Source/ProjectClient", () => ({ RenameEntry: vi.fn() }));

it("protects open documents and remaps only successfully renamed paths", async () => {
	const file = { Path: "Content/Art/mesh.glb", Name: "new.glb" };
	const folder = { Path: "Content/Art/", Name: "Models" };
	const blocked = { Error: "Close the open document before renaming it." };
	expect(await RenameEditorBrowserEntry(file, [file.Path])).toEqual(blocked);
	expect(await RenameEditorBrowserEntry(folder, [file.Path])).toEqual(blocked);
	expect(RenameEntry).not.toHaveBeenCalled();

	vi.mocked(RenameEntry).mockResolvedValueOnce({ Error: "Conflict" });
	expect(await RenameEditorBrowserEntry(file, ["Content/Art/other.glb"])).toEqual({ Error: "Conflict" });
	vi.mocked(RenameEntry).mockResolvedValueOnce({ Path: "Content/Models/" });
	const result = await RenameEditorBrowserEntry(folder, ["Content/Artwork/keep.glb"]);
	expect(RenameEntry).toHaveBeenLastCalledWith(folder.Path, folder.Name);
	if ("Error" in result) throw new Error(result.Error);
	expect(result.Remap(folder.Path)).toBe("Content/Models/");
	expect(result.Remap(file.Path)).toBe("Content/Models/mesh.glb");
	expect(result.Remap("Content/Artwork/keep.glb")).toBe("Content/Artwork/keep.glb");
});
