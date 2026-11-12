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

/** Names of Ent and StaticBox calls. A template string is not a fixed name. */
export function SceneEntities(source: string): string[] {
	const names: string[] = [];
	for (const match of source.matchAll(/\b(?:Ent|StaticBox)\(\s*"((?:\\.|[^"\\])*)"/g)) {
		names.push(JSON.parse(`"${match[1]}"`) as string);
	}
	return names;
}
