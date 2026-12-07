// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it } from "vitest";
import { ProjectLogConsoleLine, type FEditorProjectLogRecord } from "../Source/EditorProjectLog";
import { ConsoleGroupLine, ConsoleLineAt, ConsoleEntryAt, ConsoleEntrySource, ConsoleSourceLocation, FilterConsoleLines, RememberConsoleLine, ResolveConsoleSource, type FEditorConsoleEntry, type FEditorConsoleFilter } from "../Source/EditorConsoleFilter";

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

it("reads a source file and line from a console row and ignores a row without one", () => {
	const located = "[Error] Runtime (Moon.cseproject): at C:/Games/Moon/Source/Player.ts:14:2 boom (x2)";
	expect(ConsoleLineAt(`${Status}\n${located}`, Status.length + 5)).toBe(located);
	expect(ConsoleSourceLocation(located)).toEqual({ path: "C:/Games/Moon/Source/Player.ts", line: 14 });
	expect(ConsoleSourceLocation("[Info] Server (Moon.cseproject): Project server ready")).toBeUndefined();
	expect(ConsoleSourceLocation("Player.cs(8,3): error CS1002")).toEqual({ path: "Player.cs", line: 8 });
	expect(ResolveConsoleSource("Source/Player.ts", "C:/Games/Moon/Moon.cseproject")).toBe("C:/Games/Moon/Source/Player.ts");
	expect(ResolveConsoleSource("file:///C:/Games/Moon/Source/Player.ts", "")).toBe("C:/Games/Moon/Source/Player.ts");
	expect(ResolveConsoleSource("C:\\Games\\Moon\\Source\\Player.ts", "")).toBe("C:/Games/Moon/Source/Player.ts");
	expect(ResolveConsoleSource(
		"C:/Games/Moon/Source/Scripts/CPlayerStats.cs",
		"C:/Games/Moon/Moon.cseproject",
	)).toBe("Source/Scripts/CPlayerStats.cs");
	expect(ResolveConsoleSource(
		"C:/Repos/Critical-Success-Engine/src/CSEngine/Modules/Scripting/CSharp/ScriptHost.cs",
		"C:/Games/Moon/Moon.cseproject",
	)).toBe("C:/Repos/Critical-Success-Engine/src/CSEngine/Modules/Scripting/CSharp/ScriptHost.cs");
	expect(ResolveConsoleSource(
		"C:/Games/Moonlight/Source/Other.cs",
		"C:/Games/Moon/Moon.cseproject",
	)).toBe("C:/Games/Moonlight/Source/Other.cs");
});

it("keeps the C# caller when a runtime row also has a JavaScript call site", () => {
	const caller = "C:/Games/Moon/Source/Player.cs(14): careful";
	const site = "C:/Repos/Engine/GameScripts.ts:119:8";
	const ahead = ProjectLogConsoleLine(Record(
		"Warning",
		"Runtime",
		`[at ScriptWorld (${site})] [C#] ${caller}`,
	));
	const behind = ProjectLogConsoleLine(Record(
		"Warning",
		"Runtime",
		`[C#] ${caller} at ${site}`,
	));
	const url = "[at ScriptWorld (http://127.0.0.1:5173/GameScripts.ts:119:8)]"
		+ " [C#] C:\\Games\\Moon\\Source\\Player.cs(14): careful";
	expect(ConsoleSourceLocation(ahead)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
	expect(ConsoleSourceLocation(behind)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
	expect(ConsoleSourceLocation(url)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
});

it("opens the C# file from a managed stack frame written as File.cs:line N", () => {
	const stack = "[C#] Mover on \"Cart\": InvalidOperationException: broken"
		+ " at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 14";
	const site = "C:/Repos/Engine/GameScripts.ts:119:8";
	const ahead = ProjectLogConsoleLine(Record(
		"Error",
		"Runtime",
		`[at ScriptWorld (${site})] ${stack}`,
	));
	const behind = ProjectLogConsoleLine(Record(
		"Error",
		"Runtime",
		`${stack} at ${site}`,
	));
	expect(ConsoleSourceLocation(ahead)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
	expect(ConsoleSourceLocation(behind)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
	expect(ConsoleSourceLocation(stack)).toEqual({
		path: "C:/Games/Moon/Source/Player.cs",
		line: 14,
	});
});

it("keeps the first managed frame when a later engine frame is also present", () => {
	const project = "C:\\Games\\Moon\\Source\\Scripts\\CPlayerStats.cs";
	const host = "C:\\Repos\\Critical-Success-Engine\\src\\CSEngine\\Modules\\Scripting\\CSharp\\ScriptHost.cs";
	const stack = "[C#] LegacyShared on \"Ball\": InvalidOperationException: broken"
		+ ` at NativeProbe.A.CPlayerStats.Awake() in ${project}:line 20`
		+ ` at CSEngine.CSScriptHost.Execute() in ${host}:line 418`;
	expect(ConsoleSourceLocation(stack)).toEqual({
		path: "C:/Games/Moon/Source/Scripts/CPlayerStats.cs",
		line: 20,
	});
});

it("keeps structured sources in filtered groups and maps only known project Vite paths", () => {
	const project = "C:/Games/Moon/Moon.cseproject";
	const entry = {
		...Record("Error", "Gameplay", "same message"),
		SourceFile: "http://127.0.0.1:5173/@fs/C:/Games/Moon/Source/Player.ts?t=123",
		SourceLine: 14, Session: "first",
	};
	const entries: FEditorConsoleEntry[] = [];
	RememberConsoleLine(entries, "status");
	RememberConsoleLine(entries, ProjectLogConsoleLine(entry), undefined, entry);
	RememberConsoleLine(entries, ProjectLogConsoleLine(entry), undefined, { ...entry, Sequence: 2 });
	const next = { ...entry, Sequence: 3, SourceLine: 15 };
	RememberConsoleLine(entries, ProjectLogConsoleLine(next), undefined, next);
	const filter = { ...Blank, category: "Gameplay" };
	const visible = FilterConsoleLines(entries.map(ConsoleGroupLine), filter);
	expect(entries).toHaveLength(3);
	expect(entries[1]?.count).toBe(2);
	expect(ConsoleEntryAt(entries, filter, visible.indexOf("same message"))).toBe(entries[1]);
	expect(ConsoleEntryAt(entries, filter, visible.lastIndexOf("same message"))).toBe(entries[2]);
	expect(ConsoleEntrySource(entries[1], "", project)).toEqual({ path: "C:/Games/Moon/Source/Player.ts", line: 14 });
	expect(ConsoleEntrySource(entries[2], "", project)).toEqual({ path: "C:/Games/Moon/Source/Player.ts", line: 15 });
	for (const SourceFile of [
		"https://example.com/@fs/C:/Games/Moon/Source/Player.ts",
		"http://127.0.0.1:5173/Source/Player.ts",
		"http://127.0.0.1:5173/@fs/C:/Games/Sun/Source/Player.ts",
		"http://127.0.0.1:5173/@fs/C:/Games/Moon/Source/%ZZ.ts",
		"file:///C:/Games/Moon/Source/%ZZ.ts",
		"file://remote/C:/Games/Moon/Source/Player.ts",
		"http://127.0.0.1:5173/@fs/C:/Games/Moon/Source/%00.ts",
	]) {
		expect(ConsoleEntrySource({ text: "legacy", count: 1, record: { ...entry, SourceFile } }, "at Wrong.ts:99:2", project)).toBeUndefined();
	}
	const same: FEditorConsoleEntry[] = [];
	RememberConsoleLine(same, "same", undefined, entry);
	RememberConsoleLine(same, "same", undefined, next);
	RememberConsoleLine(same, "same", undefined, { ...next, Session: "second" });
	expect(same.map(item => item.count)).toEqual([1, 1, 1]);
	const managed = {
		...Record("Error", "Runtime", "at C:/Engine/GameScripts.ts:119:8"),
		Origin: "CSharp" as const,
		Stack: "at Faulty.Update() in C:/Games/Moon/Source/Player.cs:line 20\n at Host.Run() in C:/Engine/Host.cs:line 100",
	};
	expect(ConsoleEntrySource({ text: managed.Message, count: 1, record: managed }, managed.Message, project))
		.toEqual({ path: "C:/Games/Moon/Source/Player.cs", line: 20 });
	expect(ConsoleEntrySource({ text: managed.Message, count: 1, record: { ...managed, Stack: "at Faulty.Update()" } }, managed.Message, project))
		.toBeUndefined();
});
