// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SourceMapGenerator } from "source-map-js";
import type { FCseTraceFile } from "@cse/core/Engine/Diagnostics/CseTrace";
import { ETraceKind, TraceStride } from "@cse/core/Engine/Diagnostics/Trace";

/** A Test build's map of its obfuscated chunk 1a2b.js: column 200 of line 1 is CsrWorkerScene.Tick. */
export function TestMap(): string {
	const map = new SourceMapGenerator({ file: "1a2b.js" });
	map.addMapping({ generated: { line: 1, column: 199 }, original: { line: 42, column: 4 }, source: "../../Source/Modules/CSRender/CsrWorkerScene.ts", name: "Tick" });
	map.addMapping({ generated: { line: 1, column: 300 }, original: { line: 7, column: 0 }, source: "Source/App.ts" });
	return map.toString();
}

export function ErrorTrace(): FCseTraceFile {
	const names = ["[Render] frame\nError: boom\n    at a (http://127.0.0.1/assets/1a2b.js:1:200)\n    at http://127.0.0.1/assets/1a2b.js?v=1:1:301\n    at c (http://127.0.0.1/assets/other.js:5:5)\n    at native code"];
	const events = new Float64Array(TraceStride);
	events.set([ETraceKind.Error, 0, 1010, 0]);
	return { Format: 1, Kind: "csetrace", Title: "Game", Started: 1000, Ended: 1100, Threads: [{ Thread: "Render", Names: names, Events: events, Truncated: false }], Bookmarks: [], Host: null };
}
