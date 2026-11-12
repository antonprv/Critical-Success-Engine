// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Splits a project file list into assets and source. */
export function ClassifyProject(files: readonly string[], name: string): { Name: string; Content: string[]; Source: string[]; } {
	const content: string[] = [];
	const source: string[] = [];
	for (const file of files) {
		const path = file.replaceAll("\\", "/");
		if (path.startsWith("Content/")) content.push(path);
		else if (path.startsWith("Source/")) source.push(path);
	}
	content.sort();
	source.sort();
	return { Name: name, Content: content, Source: source };
}
