// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// @vitest-environment node
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { resolveConfig } from "vite";
import { expect, it, vi } from "vitest";

it("isolates editor optimizer metadata by project and descriptor only in serve", async () => {
	const configFile = resolve(import.meta.dirname, "../vite.config.ts");
	const projectA = resolve(tmpdir(), "CSE-EditorCache-A");
	const projectB = resolve(tmpdir(), "CSE-EditorCache-B");
	const Read = async (project: string, descriptor: string, command: "serve" | "build" = "serve") => {
		vi.stubEnv("CSE_EDITOR_PROJECT", project);
		vi.stubEnv("CSE_EDITOR_DESCRIPTOR", descriptor);
		return (await resolveConfig({ configFile, logLevel: "silent" }, command)).cacheDir;
	};
	try {
		const a = await Read(projectA, "Game.cseproject");
		const b = await Read(projectB, "Game.cseproject");
		const second = await Read(projectA, "Second.cseproject");
		expect(a).not.toBe(b);
		expect(a).not.toBe(second);
		expect(await Read(projectA, "Game.cseproject")).toBe(a);
		expect(a.replaceAll("\\", "/")).toContain("/Saved/Cache/Vite/Editor/");
		expect(await Read(projectA, "Game.cseproject", "build")).not.toBe(a);
		vi.stubEnv("CSE_EDITOR_PROJECT", undefined);
		vi.stubEnv("CSE_EDITOR_DESCRIPTOR", undefined);
		expect((await resolveConfig({ configFile, logLevel: "silent" }, "serve")).cacheDir).not.toBe(a);
	} finally { vi.unstubAllEnvs(); }
});
