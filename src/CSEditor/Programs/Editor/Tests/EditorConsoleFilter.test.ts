// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { ProjectLogConsoleLine, type FEditorProjectLogRecord } from "../Source/EditorProjectLog";
import { ConsoleGroupLine, FilterConsoleLines, RememberConsoleLine, type FEditorConsoleEntry, type FEditorConsoleFilter } from "../Source/EditorConsoleFilter";

const Record = (severity: string, category: string, message: string): FEditorProjectLogRecord => ({
	Sequence: 1, Time: "2026-12-05T00:00:00.000Z", Severity: severity,
	Category: category, Message: message, Project: "C:/Games/Moon/Moon.cseproject",
});

const Info = ProjectLogConsoleLine(Record("Info", "Server", "Project server ready"));
const ErrorLine = ProjectLogConsoleLine(Record("Error", "Runtime", "note (extra): kept"));
const Status = "Console shown";
const Lines = [Status, Info, ErrorLine];
const Blank: FEditorConsoleFilter = { search: "", severity: "", category: "" };

it("keeps every console line when the filters are blank", () => {
	expect(FilterConsoleLines(Lines, Blank)).toBe(Lines.join("\n"));
	expect(FilterConsoleLines(Lines, { search: "  ", severity: " ", category: "\t" })).toBe(Lines.join("\n"));
});

it("matches a search across project and editor lines without changing their order", () => {
	expect(FilterConsoleLines(Lines, { ...Blank, search: "MOON" })).toBe([Info, ErrorLine].join("\n"));
	expect(FilterConsoleLines(Lines, { ...Blank, search: "shown" })).toBe(Status);
	expect(FilterConsoleLines(Lines, { ...Blank, search: "absent" })).toBe("");
});

it("limits the project feed by severity and category and hides other editor text", () => {
	expect(FilterConsoleLines(Lines, { ...Blank, severity: "error" })).toBe(ErrorLine);
	expect(FilterConsoleLines(Lines, { ...Blank, category: "Server" })).toBe(Info);
	expect(FilterConsoleLines(Lines, { ...Blank, severity: "Info", category: "Runtime" })).toBe("");
	expect(FilterConsoleLines(Lines, { search: "ready", severity: "Info", category: "Server" })).toBe(Info);
	expect(FilterConsoleLines([ErrorLine], { ...Blank, severity: "Errorish" })).toBe("");
});

it("collapses only consecutive identical console lines and keeps them inside the buffer limit", () => {
	const entries: FEditorConsoleEntry[] = [];
	RememberConsoleLine(entries, "");
	RememberConsoleLine(entries, Info);
	RememberConsoleLine(entries, Info);
	RememberConsoleLine(entries, Status);
	RememberConsoleLine(entries, ErrorLine);
	RememberConsoleLine(entries, ErrorLine);
	RememberConsoleLine(entries, ErrorLine);
	expect(entries.map(ConsoleGroupLine)).toEqual([`${Info} (x2)`, Status, `${ErrorLine} (x3)`]);
	expect(FilterConsoleLines(entries.map(ConsoleGroupLine), { ...Blank, severity: "error" })).toBe(`${ErrorLine} (x3)`);

	const bounded: FEditorConsoleEntry[] = [];
	RememberConsoleLine(bounded, "keep");
	for (let index = 0; index < 250; index++) RememberConsoleLine(bounded, "same");
	expect(bounded.map(ConsoleGroupLine)).toEqual(["keep", "same (x250)"]);
	for (let index = 0; index < 248; index++) RememberConsoleLine(bounded, `other ${index}`);
	expect(bounded).toHaveLength(250);
	expect(bounded[0]?.text).toBe("keep");
	RememberConsoleLine(bounded, "overflow");
	expect(bounded[0]?.text).toBe("same");
	expect(ConsoleGroupLine(bounded[0]!)).toBe("same (x250)");
	expect(bounded.at(-1)?.text).toBe("overflow");
});
