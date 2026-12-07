// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	CSEditorProjectLog, ProjectLogConsoleLine, type FEditorProjectLogRecord, type FEditorProjectLogSnapshot,
} from "../Source/EditorProjectLog";

const Startup: FEditorProjectLogRecord = {
	Sequence: 1, Time: "2026-12-05T00:00:00.000Z", Severity: "Info",
	Category: "Server", Message: "Project server ready", Project: "C:/Games/Moon/Moon.cseproject",
};

function Fixture() {
	const report = vi.fn<(line: string, record?: FEditorProjectLogRecord) => void>();
	const observer = new CSEditorProjectLog(report);
	let result: FEditorProjectLogSnapshot | null = null;
	let failure: Error | null = null;
	const read = vi.fn(async () => {
		if (failure) throw failure;
		return result;
	});
	const host = { ReadProjectLogs: read };
	return {
		observer, host, read, report,
		Set: (value: FEditorProjectLogSnapshot | null) => { result = value; failure = null; },
		Fail: (error: Error) => { failure = error; },
	};
}

async function Tick(ms = 500): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it("names the descriptor file on the console line", () => {
	expect(ProjectLogConsoleLine(Startup)).toBe("[Info] Server (Moon.cseproject): Project server ready");
	expect(ProjectLogConsoleLine({ ...Startup, Project: "D:\\Games\\Sun\\Sun.cseproject" }))
		.toBe("[Info] Server (Sun.cseproject): Project server ready");
	expect(ProjectLogConsoleLine({ ...Startup, Project: "Moon.cseproject" }))
		.toBe("[Info] Server (Moon.cseproject): Project server ready");
	expect(ProjectLogConsoleLine({ ...Startup, Project: "//" })).toBe("[Info] Server (//): Project server ready");
	expect(ProjectLogConsoleLine({ ...Startup, Project: "" })).toBe("[Info] Server (): Project server ready");
});

it("appends the startup record once and stops when the project is cleared", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", {});
	await Tick(0);
	expect(f.report).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.read).toHaveBeenCalledExactlyOnceWith("Moon");
	expect(f.report).not.toHaveBeenCalled();
	f.Set({ server: 4, records: [{ ...Startup, Sequence: 0 }, Startup, { ...Startup, Sequence: 1.5 }, Startup] });
	await Tick();
	expect(f.report.mock.calls.map(call => call[0])).toEqual([
		"[Info] Server (Moon.cseproject): Project server ready",
	]);
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set({ server: 4, records: [{ ...Startup, Sequence: 2, Message: "Saved" }] });
	await Tick();
	expect(f.report).toHaveBeenLastCalledWith("[Info] Server (Moon.cseproject): Saved", { ...Startup, Sequence: 2, Message: "Saved" });
	f.observer.SetProject();
	expect(vi.getTimerCount()).toBe(0);
	f.Set({ server: 4, records: [Startup] });
	await Tick();
	expect(f.report).toHaveBeenCalledTimes(2);
});

it("reports a rising drop count once and resets it for a new server", async () => {
	const f = Fixture();
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	f.Set({ server: 4, records: [Startup], dropped: 0 });
	await Tick();
	expect(f.report.mock.calls.map(call => call[0])).toEqual([
		"[Info] Server (Moon.cseproject): Project server ready",
	]);
	f.Set({ server: 4, records: [], dropped: 0 });
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set({ server: 4, records: [], dropped: 1.5 });
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set({ server: 4, records: [], dropped: 2 });
	await Tick();
	expect(f.report).toHaveBeenLastCalledWith("Project log dropped 2 older records.");
	await Tick();
	expect(f.report).toHaveBeenCalledTimes(2);
	f.Set({ server: 4, records: [Startup], dropped: 1 });
	await Tick();
	expect(f.report).toHaveBeenCalledTimes(2);
	f.Set({ server: 5, records: [Startup], dropped: 1 });
	await Tick();
	expect(f.report.mock.calls.map(call => call[0]).slice(-2)).toEqual([
		"[Info] Server (Moon.cseproject): Project server ready",
		"Project log dropped 1 older record.",
	]);
});

it("reports one loss, then a new server's record, and ignores a stale read", async () => {
	const f = Fixture();
	f.Fail(new Error("closed"));
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report).toHaveBeenCalledExactlyOnceWith("Project log unavailable: Error: closed");
	await Tick();
	expect(f.report).toHaveBeenCalledOnce();
	f.Set({ server: 1, records: [Startup] });
	await Tick();
	expect(f.report).toHaveBeenLastCalledWith("[Info] Server (Moon.cseproject): Project server ready", Startup);
	f.Set(null);
	await Tick();
	expect(f.report).toHaveBeenLastCalledWith("Project log unavailable: The project server is no longer available.");
	await Tick();
	expect(f.report).toHaveBeenCalledTimes(3);
	f.Set({ server: 8, records: [Startup] });
	await Tick();
	expect(f.report).toHaveBeenLastCalledWith("[Info] Server (Moon.cseproject): Project server ready", Startup);
	let resolveRead!: (value: FEditorProjectLogSnapshot | null) => void;
	const read = vi.fn(() => new Promise<FEditorProjectLogSnapshot | null>((resolve) => { resolveRead = resolve; }));
	f.observer.SetProject("Sun", { ReadProjectLogs: read });
	await Promise.resolve();
	f.observer.SetProject();
	resolveRead({ server: 9, records: [{ ...Startup, Project: "C:/Games/Sun/Sun.cseproject", Message: "late" }] });
	await Promise.resolve();
	expect(f.report).toHaveBeenCalledTimes(4);
	expect(vi.getTimerCount()).toBe(0);
	let rejectRead!: (error: Error) => void;
	const failing = vi.fn(() => new Promise<FEditorProjectLogSnapshot | null>((_resolve, reject) => { rejectRead = reject; }));
	f.observer.SetProject("Moon", { ReadProjectLogs: failing });
	await Promise.resolve();
	f.observer.SetProject();
	rejectRead(new Error("late"));
	await Promise.resolve();
	expect(f.report).toHaveBeenCalledTimes(4);
	expect(vi.getTimerCount()).toBe(0);
});

it("retains the source pair and separate stack when delivering a project record", async () => {
	const f = Fixture();
	const record = {
		...Startup, Sequence: 2, Severity: "Error", Category: "Gameplay",
		Message: "legacy text", SourceFile: "C:/Games/Moon/Source/Player.ts",
		SourceLine: 14, Stack: "Error: fault\n    at Update",
	};
	f.Set({ server: 4, records: [record] });
	f.observer.SetProject("Moon", f.host);
	await Tick(0);
	expect(f.report).toHaveBeenCalledOnce();
	expect(f.report.mock.calls[0]?.[1]).toEqual(record);
	expect(f.report.mock.calls[0]?.[0]).toContain("Error: fault");
});
