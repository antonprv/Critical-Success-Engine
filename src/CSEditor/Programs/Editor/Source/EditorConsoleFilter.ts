// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FEditorProjectLogRecord } from "./EditorProjectLog";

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
function ConsoleLineFilter(filter: FEditorConsoleFilter): (line: string) => boolean {
	const search = filter.search.trim().toLowerCase();
	const severity = filter.severity.trim().toLowerCase();
	const category = filter.category.trim().toLowerCase();
	return (line) => {
		if (search && !line.toLowerCase().includes(search)) return false;
		if (!severity && !category) return true;
		const parsed = ProjectConsoleLine(line);
		if (!parsed) return false;
		if (severity && parsed.severity.toLowerCase() !== severity) return false;
		if (category && parsed.category.toLowerCase() !== category) return false;
		return true;
	};
}

export function FilterConsoleLines(lines: readonly string[], filter: FEditorConsoleFilter): string {
	return lines.filter(ConsoleLineFilter(filter)).join("\n");
}

export interface FEditorConsoleEntry {
	text: string;
	count: number;
	record?: FEditorProjectLogRecord;
}

/** Stores a console line. An immediate repeat increments the last entry instead of using another slot. */
export function RememberConsoleLine(entries: FEditorConsoleEntry[], text: string, limit = 250, record?: FEditorProjectLogRecord): void {
	if (!text) return;
	const last = entries.at(-1);
	if (last !== undefined && last.text === text
		&& (last.record === undefined) === (record === undefined)
		&& last.record?.Project === record?.Project && last.record?.Session === record?.Session
		&& last.record?.Origin === record?.Origin && last.record?.SourceFile === record?.SourceFile
		&& last.record?.SourceLine === record?.SourceLine && last.record?.Stack === record?.Stack) {
		last.count += 1;
		return;
	}
	entries.push({ text, count: 1, ...(record === undefined ? {} : { record }) });
	if (entries.length > limit) entries.shift();
}

/** Shows a repeated line once, with its arrival count. */
export function ConsoleGroupLine(entry: FEditorConsoleEntry): string {
	return entry.count > 1 ? `${entry.text} (x${entry.count})` : entry.text;
}

/** Maps the displayed, filtered text offsets back to the original entries. */
export function ConsoleEntryAt(
	entries: readonly FEditorConsoleEntry[], filter: FEditorConsoleFilter, offset: number,
): FEditorConsoleEntry | undefined {
	const matches = ConsoleLineFilter(filter);
	let start = 0;
	for (const entry of entries) {
		const text = ConsoleGroupLine(entry);
		if (!matches(text)) continue;
		const end = start + text.length;
		if (offset >= start && offset <= end) return entry;
		start = end + 1;
	}
	return undefined;
}

export interface FConsoleSourceLocation {
	path: string;
	line: number;
}

/** The console row under a caret. An offset on a newline belongs to the row that ends there. */
export function ConsoleLineAt(text: string, offset: number): string {
	const index = Math.max(0, Math.min(offset, text.length));
	const start = text.lastIndexOf("\n", index - 1) + 1;
	const end = text.indexOf("\n", index);
	return text.slice(start, end < 0 ? undefined : end);
}

const SourceFile = /((?:[A-Za-z]:[\\/]|\\\\|\/)?(?:[^:\n()"'`<>]+?)\.(?:ts|tsx|mts|cts|js|mjs|cjs|cs|vue))(?::(?:line\s+)?(\d+)(?::\d+)?|\((\d+)(?:,\d+)?\))/giu;

/** The source carried by a console row. A C# row keeps its first managed frame. */
export function ConsoleSourceLocation(line: string): FConsoleSourceLocation | undefined {
	let found: FConsoleSourceLocation | undefined;
	let managed: FConsoleSourceLocation | undefined;
	for (const match of line.matchAll(SourceFile)) {
		const start = match.index ?? 0;
		const before = line.slice(Math.max(0, start - 40), start);
		const scheme = before.lastIndexOf("://");
		if (scheme >= 0 && !/\s/u.test(before.slice(scheme))) continue;
		const lineNumber = Number(match[2] ?? match[3]);
		const path = match[1];
		if (!path || !Number.isInteger(lineNumber) || lineNumber < 1) continue;
		found = { path: path.replaceAll("\\", "/"), line: lineNumber };
		if (managed === undefined && found.path.toLowerCase().endsWith(".cs")) managed = found;
	}
	return line.includes("[C#]") && managed ? managed : found;
}

/** Uses structured source fields first. Only the known local Vite file URL is mapped to a project path. */
export function ConsoleEntrySource(entry: FEditorConsoleEntry | undefined, row: string, projectFile: string): FConsoleSourceLocation | undefined {
	const record = entry?.record;
	if (!record) return ConsoleSourceLocation(row);
	if (record.SourceFile !== undefined || record.SourceLine !== undefined) {
		const line = record.SourceLine;
		let path = record.SourceFile;
		if (!path || line === undefined || !Number.isSafeInteger(line) || line < 1) return undefined;
		try {
			if (/^https?:\/\//iu.test(path)) {
				const url = new URL(path);
				if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
					|| !url.pathname.startsWith("/@fs/")) return undefined;
				path = decodeURIComponent(url.pathname.slice(5));
				if (/^[A-Za-z]:\//u.test(path) === false && !path.startsWith("/")) path = "/" + path;
				const relative = ResolveConsoleSource(path, projectFile);
				if (/^[A-Za-z]:\//u.test(relative) || relative.startsWith("/")) return undefined;
			} else if (/^file:\/\//iu.test(path)) {
				const url = new URL(path);
				if (url.hostname !== "" || url.search || url.hash) return undefined;
				path = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:)/u, "");
			} else if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(path) && !/^[A-Za-z]:[\\/]/u.test(path)) return undefined;
		} catch { return undefined; }
		if (/[\u0000-\u001F\u007F]/u.test(path) || !/\.(?:ts|tsx|mts|cts|js|mjs|cjs|cs|vue)$/iu.test(path)) return undefined;
		return { path, line };
	}
	if (record.Origin === "CSharp") {
		const source = ConsoleSourceLocation("[C#] " + (record.Stack ?? record.Message));
		return source?.path.toLowerCase().endsWith(".cs") ? source : undefined;
	}
	return ConsoleSourceLocation(row);
}

/** A path inside the open project is requested relative to that project. A path outside it stays absolute. */
export function ResolveConsoleSource(path: string, projectFile = ""): string {
	let file = path.trim();
	if (file.toLowerCase().startsWith("file:")) {
		file = decodeURIComponent(file.replace(/^file:\/\//iu, "")).replace(/^\/(?=[A-Za-z]:)/u, "");
	}
	file = file.replaceAll("\\", "/");
	const absolute = /^[A-Za-z]:\//u.test(file) || file.startsWith("/");
	const project = projectFile.replaceAll("\\", "/");
	const slash = project.lastIndexOf("/");
	const directory = slash >= 0 ? project.slice(0, slash) : "";
	if (!absolute) {
		if (directory.length === 0) return file;
		return `${directory}/${file.replace(/^\.\//u, "")}`;
	}
	const prefix = directory.length > 0 ? `${directory}/` : "";
	if (prefix.length > 0 && file.toLowerCase().startsWith(prefix.toLowerCase())) {
		const relativePath = file.slice(prefix.length);
		if (relativePath.length > 0 && !relativePath.split("/").some(part => part === "" || part === "." || part === "..")) return relativePath;
	}
	return file;
}
