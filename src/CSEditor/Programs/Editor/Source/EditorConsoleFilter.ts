// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FEditorConsoleFilter {
	search: string;
	severity: string;
	category: string;
}

interface FProjectConsoleLine {
	severity: string;
	category: string;
}

/** Reads a project-log console line. The file name is the first `(...)` after the category. */
function ProjectConsoleLine(line: string): FProjectConsoleLine | undefined {
	const head = /^\[([^\]]+)\] /u.exec(line);
	if (!head?.[1]) return undefined;
	const rest = line.slice(head[0].length);
	const fileAt = rest.indexOf(" (");
	if (fileAt < 0) return undefined;
	const end = rest.indexOf("): ", fileAt + 2);
	if (end < 0) return undefined;
	return { severity: head[1], category: rest.slice(0, fileAt) };
}

/** Shows editor text with the project feed. Severity and category apply only to project lines. */
export function FilterConsoleLines(lines: readonly string[], filter: FEditorConsoleFilter): string {
	const search = filter.search.trim().toLowerCase();
	const severity = filter.severity.trim().toLowerCase();
	const category = filter.category.trim().toLowerCase();
	return lines.filter((line) => {
		if (search && !line.toLowerCase().includes(search)) return false;
		if (!severity && !category) return true;
		const parsed = ProjectConsoleLine(line);
		if (!parsed) return false;
		if (severity && parsed.severity.toLowerCase() !== severity) return false;
		if (category && parsed.category.toLowerCase() !== category) return false;
		return true;
	}).join("\n");
}
