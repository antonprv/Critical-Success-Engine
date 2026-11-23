// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CreateDraft } from "../../../Modules/ContentBrowser/Source/Factories";
import { SaveNewFile, SaveNewFolder } from "../../../Modules/ContentBrowser/Source/ProjectClient";

export async function CreateEditorBrowserItem(
	payload: string, browser: "content" | "source",
): Promise<{ Root: "source" | "content"; Path: string } | { Error: string }> {
	let kind = "";
	let itemName = "";
	let folder = "";
	try {
		const parsed = JSON.parse(payload) as { Kind?: unknown; Name?: unknown; Folder?: unknown; };
		kind = typeof parsed.Kind === "string" ? parsed.Kind : "";
		itemName = typeof parsed.Name === "string" ? parsed.Name : "";
		folder = typeof parsed.Folder === "string" ? parsed.Folder : "";
	} catch {
		return { Error: "That item could not be created." };
	}
	if (!folder) folder = browser === "source" ? "Source/" : "Content/";
	const draft = CreateDraft(kind, itemName, folder);
	if ("Error" in draft) {
		return { Error: draft.Error };
	}
	const saved = draft.Path.endsWith("/")
		? await SaveNewFolder(draft.Path)
		: await SaveNewFile(draft.Path, draft.Text);
	if ("Error" in saved) {
		return { Error: saved.Error };
	}
	return { Root: draft.Root, Path: saved.Path };
}
