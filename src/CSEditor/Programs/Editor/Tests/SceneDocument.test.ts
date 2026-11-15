// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenSceneDocument, SceneDocument, type SceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import { ReadSceneDocument, SaveSceneDocument } from "../../../Modules/SceneEdit/Source/SceneStore";

afterEach(() => vi.unstubAllGlobals());

describe("scene document storage", () => {
	it("writes one source file, preserves other files, and refuses conflicts and unsupported changes", () => {
		const root = mkdtempSync(join(tmpdir(), "cse-scene-"));
		try {
			mkdirSync(join(root, "Source/Scenes"), { recursive: true });
			const source = 'export const scene = Ent("A", [], { position: [0, 1, 0], localEntityId: "a", tags: Tags() });\n';
			const path = "Source/Scenes/A.ts";
			writeFileSync(join(root, path), source);
			writeFileSync(join(root, "Source/Scenes/B.ts"), 'Ent("B", [])');
			const file = ReadSceneDocument(root, path);
			if ("Error" in file) throw new Error(file.Error);
			file.Entities[0]!.Position = [3, 1, 0];
			const saved = SaveSceneDocument(root, path, file.Text, file.Entities);
			expect(saved).toHaveProperty("Text");
			expect(readFileSync(join(root, path), "utf8")).toBe(source.replace("[0, 1, 0]", "[3, 1, 0]"));
			expect(readFileSync(join(root, "Source/Scenes/B.ts"), "utf8")).toBe('Ent("B", [])');
			expect(SaveSceneDocument(root, path, source, file.Entities)).toMatchObject({ Code: "conflict" });
			expect(SaveSceneDocument(root, path, source, [])).toMatchObject({ Code: "invalid" });
			expect(ReadSceneDocument(root, "../outside.ts")).toMatchObject({ Code: "denied" });
			expect(SaveSceneDocument(root, "Content/a.ts", source, file.Entities)).toMatchObject({ Code: "denied" });
			expect(ReadSceneDocument(root, "Source/Scenes/Missing.ts")).toMatchObject({ Code: "io" });
			writeFileSync(join(root, path), "const broken = (");
			expect(ReadSceneDocument(root, path)).toMatchObject({ Code: "invalid" });
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	it("keeps edits made during a save dirty and keeps the previous source version after failure", async () => {
		const file: SceneFile = { Path: "Source/Scenes/A.ts", Text: "original", Entities: [{ Name: "A", Components: [], Position: [0, 1, 0] }] };
		const document = new SceneDocument(file);
		const entities = [{ Position: [0, 1, 0] as [number, number, number], Components: [], Name: "A" }];
		expect(document.Changed(entities)).toBe(false);
		entities[0]!.Position[0] = 3;
		const bodies: Record<string, unknown>[] = [];
		let finish!: (response: Response) => void;
		vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
			bodies.push(JSON.parse(init.body as string));
			return new Promise<Response>((resolve) => { finish = resolve; });
		}));
		const pending = document.Save(entities);
		expect(await document.Save(entities)).toContain("still saving");
		entities[0]!.Position[0] = 4;
		finish(Response.json({ Path: file.Path, Text: "saved3" }));
		expect(await pending).toBe(`Saved ${file.Path}`);
		expect(document.Text).toBe("saved3");
		expect(document.Changed(entities)).toBe(true);
		const refused = document.Save(entities);
		finish(Response.json({ Error: "The file changed on disk." }, { status: 409 }));
		expect(await refused).toContain("changed on disk");
		expect(document.Text).toBe("saved3");
		expect(bodies.map((body) => body.Expected)).toEqual(["original", "saved3"]);
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
		expect(await document.Save(entities)).toContain("changes are still open");
	});

	it("reports open failures and returns an exact source snapshot on success", async () => {
		const file: SceneFile = { Path: "Source/Scenes/A.ts", Text: "source", Entities: [] };
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(file)));
		expect(await OpenSceneDocument(file.Path)).toEqual(file);
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ Error: "Bad scene" }, { status: 422 })));
		expect(await OpenSceneDocument()).toEqual({ Error: "Bad scene" });
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
		expect(await OpenSceneDocument()).toEqual({ Error: "The scene could not be opened." });
	});
});
