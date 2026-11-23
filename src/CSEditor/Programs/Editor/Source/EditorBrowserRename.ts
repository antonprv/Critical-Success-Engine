// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { RenameEntry } from "../../../Modules/ContentBrowser/Source/ProjectClient";

export async function RenameEditorBrowserEntry(
	request: { Path: string; Name: string },
	openPaths: readonly string[],
): Promise<{ Path: string; Remap: (path: string) => string } | { Error: string }> {
	const from = request.Path;
	const matches = (path: string): boolean => path === from || (from.endsWith("/") && path.startsWith(from));
	if (openPaths.some(matches)) return { Error: "Close the open document before renaming it." };

	const result = await RenameEntry(from, request.Name);
	if ("Error" in result) return result;
	return {
		Path: result.Path,
		Remap: (path) => matches(path) ? result.Path + path.slice(from.length) : path,
	};
}
