// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi, afterEach } from "vitest";
import { WriteProjectText } from "../../../Modules/ContentBrowser/Source/ProjectStore";
import { CSProjectCodeHost, ProjectCodeHost } from "../../../Modules/ContentBrowser/Source/ProjectCodeHost";
import { CodeSession } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/CodeSession";

afterEach(() => vi.unstubAllGlobals());

describe("saving project documents", () => {
	it("uses the canonical constructor", () => {
		expect(ProjectCodeHost).toBe(CSProjectCodeHost);
		expect(CSProjectCodeHost.name).toBe("CSProjectCodeHost");
	});

	it("saves shorter Unicode text and refuses stale, missing and read-only paths", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-save-"));
		try {
			mkdirSync(join(root, "Source"));
			mkdirSync(join(root, "Library"));
			writeFileSync(join(root, "Source/Player.ts"), "// Original source\n", "utf8");
			writeFileSync(join(root, "Library/Shared.ts"), "shared", "utf8");
			expect(WriteProjectText(root, "Source/Player.ts", "// Игрок\n", "// Original source\n")).toEqual({ Path: "Source/Player.ts" });
			expect(readFileSync(join(root, "Source/Player.ts"), "utf8")).toBe("// Игрок\n");
			expect(WriteProjectText(root, "Source/Player.ts", "overwrite", "// Original source\n")).toMatchObject({ Code: "conflict" });
			expect(WriteProjectText(root, "Source/Missing.ts", "new", "")).toMatchObject({ Code: "io" });
			for (const path of ["Source/../Library/Shared.ts", "Library/Shared.ts", "Source/", "C:/outside.ts"]) {
				expect(WriteProjectText(root, path, "overwrite", "shared")).toMatchObject({ Code: "denied" });
			}
			expect(readFileSync(join(root, "Source/Player.ts"), "utf8")).toBe("// Игрок\n");
			expect(readFileSync(join(root, "Library/Shared.ts"), "utf8")).toBe("shared");
			expect(readdirSync(join(root, "Source"))).toEqual(["Player.ts"]);
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	it("carries the last read version through repeated saves and retains it on failure", async () => {
		const requests: Record<string, string>[] = [];
		let refuse = false;
		vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/cse-project.json") return { ok: true, json: async () => ({ Source: ["Source/", "Source/Player.ts"], Content: ["Content/Hud.ui.json", "Content/Hero.glb"] }) };
			if (!init) return { ok: true, text: async () => "original" };
			requests.push(JSON.parse(init.body as string));
			return { ok: !refuse, json: async () => refuse ? { Error: "The file changed on disk." } : { Path: "Source/Player.ts" } };
		}));
		const saved = vi.fn();
		const host = new CSProjectCodeHost(saved);
		expect(await host.Files()).toEqual(["Content/Hud.ui.json", "Source/Player.ts"]);
		await expect(host.Write("Source/Player.ts", "first")).rejects.toThrow("Open the file");
		const session = new CodeSession(host);
		await session.Open("Source/Player.ts");
		session.Edit("Source/Player.ts", "first");
		expect(await session.Save()).toBe("Saved Source/Player.ts");
		refuse = true;
		await session.Refresh();
		await session.ReadAll();
		session.Edit("Source/Player.ts", "second");
		expect(await session.Save()).toContain("changed on disk");
		expect(session.Tab("Source/Player.ts")?.Changed).toBe(true);
		expect(saved.mock.calls).toEqual([["Source/Player.ts", "first", "original"]]);
		refuse = false;
		session.Edit("Source/Player.ts", "third");
		expect(await session.Save()).toBe("Saved Source/Player.ts");
		expect(requests.map((request) => request.Expected)).toEqual(["original", "first", "first"]);
		expect(saved.mock.calls).toEqual([
			["Source/Player.ts", "first", "original"],
			["Source/Player.ts", "third", "first"],
		]);
	});
});
