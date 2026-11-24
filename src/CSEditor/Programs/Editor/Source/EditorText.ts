// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Reads a project file through the editor's text endpoint. */
export async function ReadEditorText(
	path: string, signal?: AbortSignal,
): Promise<string | undefined> {
	const response = await fetch(
		`/cse-text?path=${encodeURIComponent(path)}`, signal && { signal },
	);
	return response.ok ? response.text() : undefined;
}
