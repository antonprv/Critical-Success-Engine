// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { EncodeTrace } from "@cse/core/Engine/Diagnostics/CseTrace";
import { TraceKind } from "@cse/core/Engine/Diagnostics/Trace";
import { ErrorTrace, TestMap } from "./Fixtures";
import { CollectedRows, CpuRows, ErrorRows, OpenTrace, SummaryText } from "../Source/ProfilerModel";
import { HumanName, SymbolTable } from "../Source/Symbols";

describe("a build's symbols", () => {
	it("read an obfuscated stack as the code that was written", () => {
		const symbols = new SymbolTable(new Map([["assets\\1a2b.js.map", TestMap()]]));
		expect(symbols.Count).toBe(1);
		expect(symbols.Resolve("at a (http://127.0.0.1/assets/1a2b.js:1:200)")).toBe("Tick (Source/Modules/CSRender/CsrWorkerScene.ts:42:5)");
		// no name in the map: the frame's own; none at all: anonymous
		expect(symbols.Resolve("at http://127.0.0.1/assets/1a2b.js:1:301")).toBe("(anonymous) (Source/App.ts:7:1)");
		expect(symbols.Resolve("at f (http://127.0.0.1/assets/1a2b.js:1:301)")).toBe("f (Source/App.ts:7:1)");
		// what it has no map for, or where the map says nothing, as it was
		expect(symbols.Resolve("at c (http://x/other.js:5:5)")).toBe("at c (http://x/other.js:5:5)");
		expect(symbols.Resolve("at a (http://x/1a2b.js:9:9)")).toBe("at a (http://x/1a2b.js:9:9)");
		expect(symbols.Resolve("at native code")).toBe("at native code");
		expect(new SymbolTable().Count).toBe(0);
		expect(symbols.ResolveSite("a 1a2b.js:1:200")).toBe("Tick (Source/Modules/CSRender/CsrWorkerScene.ts:42:5)");
		expect(symbols.ResolveSite("a other.js:1:200")).toBe("a other.js:1:200");
		expect(symbols.ResolveSite("Tick RenderWorker:10")).toBe("Tick RenderWorker:10");
		expect(HumanName("wasm-function[645]")).toBe("WASM #645");
		expect(HumanName("")).toBe("(anonymous)");
		expect(symbols.Locate("wasm-function[1]", "", 0, 0)).toEqual({ Name: "WASM #1", File: "", Line: "" });
		expect(symbols.Locate("a", "http://127.0.0.1/assets/1a2b.js", 1, 200)).toEqual({ Name: "Tick", File: "Source/Modules/CSRender/CsrWorkerScene.ts", Line: "42:5" });
		expect(symbols.Locate("Draw", "RenderWorker.js", 21, 5)).toEqual({ Name: "Draw", File: "RenderWorker.js", Line: "21:5" });
		expect(symbols.Locate("", "?", 1, 1)).toEqual({ Name: "(anonymous)", File: "?", Line: "1:1" });
		expect(symbols.Locate("Tick", "http://", 0, 0)).toEqual({ Name: "Tick", File: "", Line: "" });
	});

	it("show every error, its stack through them", () => {
		const report = OpenTrace(EncodeTrace(ErrorTrace(), false));
		expect(ErrorRows(report)[0]).toMatchObject({ Cells: { Thread: "Render", At: "10.000", Message: "[Render] frame\nError: boom" }, Error: true });
		expect(ErrorRows(report)[0]!.Cells["Where"]).toContain("at a (http://127.0.0.1/assets/1a2b.js:1:200)");
		const resolved = ErrorRows(report, new SymbolTable(new Map([["1a2b.js.map", TestMap()]])))[0]!.Cells["Where"]!;
		expect(resolved.split("  <  ")).toEqual(["Tick (Source/Modules/CSRender/CsrWorkerScene.ts:42:5)", "(anonymous) (Source/App.ts:7:1)", "at c (http://127.0.0.1/assets/other.js:5:5)", "at native code"]);
		expect(SummaryText(report)).toContain("1 errors");
		const quiet = OpenTrace(EncodeTrace({ ...ErrorTrace(), Threads: [{ Thread: "Main", Names: ["no stack"], Events: Float64Array.of(TraceKind.Error, 0, 1001, 0), Truncated: false }] }, false));
		expect(ErrorRows(quiet)[0]!.Cells["Where"]).toBe("-");
	});

	it("maps recorded allocation sites when symbols are selected", () => {
		const trace = { ...ErrorTrace(), Host: { Gc: [], Collected: [{ Thread: "Render", Site: "a 1a2b.js:1:200", Bytes: 2048, Count: 4 }] } };
		const report = OpenTrace(EncodeTrace(trace, false));
		const symbols = new SymbolTable(new Map([["1a2b.js.map", TestMap()]]));
		expect(CollectedRows(report)[0]!.Cells["Site"]).toBe("a 1a2b.js:1:200");
		expect(CollectedRows(report, symbols)[0]!.Cells).toEqual({ Thread: "Render", Site: "Tick (Source/Modules/CSRender/CsrWorkerScene.ts:42:5)", KB: "2.0", Samples: "4" });
	});

	it("maps a sampled CPU path while preserving timing and nesting", () => {
		const trace = { ...ErrorTrace(), Host: { Gc: [], Collected: [], Cpu: [{ Thread: "Render", Profile: { startTime: 0, endTime: 2000, nodes: [{ id: 1, callFrame: { functionName: "", url: "", lineNumber: -1, columnNumber: -1 }, children: [2] }, { id: 2, callFrame: { functionName: "a", url: "https://x/1a2b.js", lineNumber: 0, columnNumber: 199 } }], samples: [2, 2], timeDeltas: [0, 2000] } }] } };
		const report = OpenTrace(EncodeTrace(trace, false));
		const symbols = new SymbolTable(new Map([["1a2b.js.map", TestMap()]]));
		expect(CpuRows(report, symbols)[1]!.Cells).toEqual({ Thread: "Render", Function: "│ Tick", File: "Source/Modules/CSRender/CsrWorkerScene.ts", Line: "42:5", Self: "2.000", Total: "2.000", Samples: "2" });
	});
});
