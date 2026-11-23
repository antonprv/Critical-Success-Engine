// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { EditorPluginsPath, ProjectPluginState } from "../Source/ProjectPlugins";

afterEach(() => vi.unstubAllGlobals());

it("rejects invalid changes and restores defaults after a failed first save", async () => {
	const state = new ProjectPluginState([{ Id: "Hello", EnabledByDefault: true }]);
	expect(state.IsEnabled("unknown")).toBe(false);
	await expect(state.SetEnabled("Hello", false)).rejects.toThrow("Open a project");
	await state.Load([]);
	await expect(state.SetEnabled("unknown", false)).rejects.toThrow("not installed");
	vi.stubGlobal("fetch", vi.fn(async () => Response.json({ Error: "Conflict" }, { status: 409 })));
	await expect(state.SetEnabled("Hello", false)).rejects.toThrow("Conflict");
	expect(state.IsEnabled("Hello")).toBe(true);
});

it("validates saved flags before replacing the active project settings", async () => {
	const state = new ProjectPluginState([{ Id: "Hello", EnabledByDefault: true }]);
	let source: unknown = { FileVersion: 1, Enabled: { Hello: false } };
	vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(source))));
	await state.Load([EditorPluginsPath]);
	expect(state.IsEnabled("Hello")).toBe(false);
	for (const bad of [
		null, { FileVersion: 2 }, { FileVersion: 1 }, { FileVersion: 1, Enabled: "no" },
		{ FileVersion: 1, Enabled: [] }, { FileVersion: 1, Enabled: { Hello: "no" } },
	]) {
		source = bad;
		await expect(state.Load([EditorPluginsPath])).rejects.toThrow("settings are damaged");
		expect(state.IsEnabled("Hello")).toBe(false);
	}
});
