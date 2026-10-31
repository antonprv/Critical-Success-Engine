// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SourceMapConsumer, type RawSourceMap } from "source-map-js";

/** A stack frame's place: "at Name (url:line:column)" or "at url:line:column". */
const Frame = /^at\s+(?:(.*?)\s+\()?(.*?):(\d+):(\d+)\)?$/u;

/**
 * A Test or Prod build's symbols: the source maps its build left beside it (`<build>.Symbols`, BuildModes.ts), by the
 * name of the file they map. With them an error's stack - frames in obfuscated, hash-named files - reads as the code
 * that was written: its file, line and function.
 */
export class SymbolTable {
	private readonly _maps = new Map<string, SourceMapConsumer>();

	/** `maps`: each map's text by its path in the symbols folder (assets/1a2b.js.map). */
	public constructor(maps: ReadonlyMap<string, string> = new Map()) {
		for (const [path, text] of maps) {
			const file = path.replace(/\\/gu, "/").split("/").pop()!.replace(/\.map$/u, "");
			this._maps.set(file, new SourceMapConsumer(JSON.parse(text) as RawSourceMap));
		}
	}

	public get Count(): number {
		return this._maps.size;
	}

	/**
	 * A sampled frame as people read it: WASM indices become "WASM #n", a mapped
	 * file keeps its written name, line and column.
	 */
	public Locate(name: string, url: string, line: number, column: number): { Name: string; File: string; Line: string; } {
		const display = HumanName(name);
		const file = url.split(/[?#]/u)[0]!.split("/").pop() || "";
		if (!url || line <= 0) return { Name: display, File: file, Line: "" };
		const resolved = this.Resolve(`at ${name || "(anonymous)"} (${url}:${line}:${column})`);
		const mapped = /^(.*) \((.+):(\d+):(\d+)\)$/u.exec(resolved);
		if (mapped && !resolved.startsWith("at ")) return { Name: mapped[1]!, File: mapped[2]!, Line: `${mapped[3]}:${mapped[4]}` };
		return { Name: display, File: file || url, Line: `${line}:${column}` };
	}

	/** Resolve a sampled allocation site, preserving old traces without columns. */
	public ResolveSite(site: string): string {
		const match = /^(.*?) (.+):(\d+):(\d+)$/u.exec(site);
		if (!match) return site;
		const resolved = this.Resolve(`at ${match[1]} (${match[2]}:${match[3]}:${match[4]})`);
		return resolved.startsWith("at ") ? site : resolved;
	}

	/** A frame as written: `Function (Source/File.ts:line:column)`; a frame it has no map for, as it was. */
	public Resolve(frame: string): string {
		const parsed = Frame.exec(frame.trim());
		if (!parsed) return frame;
		const [, name, url, line, column] = parsed;
		const map = this._maps.get(url!.split(/[?#]/u)[0]!.split("/").pop()!);
		if (!map) return frame;
		const original = map.originalPositionFor({ line: Number(line), column: Number(column) - 1 });
		if (original.source === null) return frame;
		const source = original.source.replace(/^(?:\.\.\/)+/u, "");
		return `${original.name ?? name ?? "(anonymous)"} (${source}:${original.line}:${original.column + 1})`;
	}
}

/** Chromium's wasm-function[12] is not a name anyone can read. */
export function HumanName(name: string): string {
	const wasm = /^wasm-function\[(\d+)\]$/u.exec(name);
	if (wasm) return `WASM #${wasm[1]}`;
	return name || "(anonymous)";
}
