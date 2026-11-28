// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { EditorPluginsPath, ProjectPluginState } from "../Source/ProjectPlugins";

it("uses the canonical project plugin constructor", async () => {
	const api = await import("../Source/ProjectPlugins");
	expect(api.ProjectPluginState).toBe(api.CSProjectPluginState);
	expect(api.CSProjectPluginState.name).toBe("CSProjectPluginState");
});

afterEach(() => vi.unstubAllGlobals());

it("rejects invalid changes and restores defaults after a failed first save", async () => {
	const state = new ProjectPluginState([{ Id: "Hello", EnabledByDefault: true }]);
	expect(state.IsEnabled("unknown")).toBe(false);
	await expect(state.SetEnabled("Hello", false)).rejects.toThrow("Open a project");
	await state.Load([]);
	await expect(state.SetEnabled("unknown", false)).rejects.toThrow("not installed");
	const write = vi.fn(async (_url: string, _options: RequestInit) =>
		Response.json({ Error: "Conflict" }, { status: 409 }));
	vi.stubGlobal("fetch", write);
	await expect(state.SetEnabled("Hello", "false" as unknown as boolean)).rejects.toThrow("not installed");
	expect(write).not.toHaveBeenCalled();
	await expect(state.SetEnabled("Hello", false)).rejects.toThrow("Conflict");
	expect(state.IsEnabled("Hello")).toBe(true);
	write.mockResolvedValueOnce(Response.json({ Path: EditorPluginsPath }));
	await expect(state.SetEnabled("Hello", false)).resolves.toBe(true);
	expect(write).toHaveBeenLastCalledWith("/cse-create", expect.objectContaining({ method: "POST" }));
	await expect(state.SetEnabled("Hello", false)).resolves.toBe(false);
	expect(write).toHaveBeenCalledTimes(2);
	expect(state.IsEnabled("Hello")).toBe(false);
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

it("keeps the loaded revision and unrelated data when retrying a conflicting write", async () => {
	const state = new ProjectPluginState([{ Id: "Hello", EnabledByDefault: true }]);
	const source = '{"FileVersion":1,"Enabled":{"Hello":false,"Future":true},"OwnerNotes":"keep"}';
	const fetchText = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST"
		? Response.json({ Error: "Conflict" }, { status: 409 })
		: new Response(source));
	vi.stubGlobal("fetch", fetchText);
	await state.Load([EditorPluginsPath]);
	await expect(state.SetEnabled("Hello", true)).rejects.toThrow("Conflict");
	expect(state.IsEnabled("Hello")).toBe(false);
	fetchText.mockResolvedValueOnce(Response.json({ Path: EditorPluginsPath }));
	await expect(state.SetEnabled("Hello", true)).resolves.toBe(true);
	const [url, options] = fetchText.mock.calls.at(-1)!;
	expect(url).toBe("/cse-text");
	const request = JSON.parse(String(options?.body));
	expect(request.Expected).toBe(source);
	expect(JSON.parse(request.Text)).toEqual({ FileVersion: 1, Enabled: { Hello: true, Future: true }, OwnerNotes: "keep" });
	expect(state.IsEnabled("Hello")).toBe(true);
	expect(state.IsEnabled("Future")).toBe(false);
});

it.each(["success", "failure"] as const)("ignores an older plugin settings response after a newer load on %s", async (result) => {
	const state = new ProjectPluginState([{ Id: "Hello", EnabledByDefault: true }]);
	let finishOld!: (response: Response) => void;
	const oldResponse = new Promise<Response>((resolve) => { finishOld = resolve; });
	const fetch = vi.fn<() => Promise<Response>>()
		.mockImplementationOnce(() => oldResponse)
		.mockResolvedValueOnce(Response.json({ FileVersion: 1, Enabled: { Hello: false } }));
	vi.stubGlobal("fetch", fetch);
	const oldLoad = state.Load([EditorPluginsPath]);
	try {
		await state.Load([EditorPluginsPath]);
		expect(state.IsEnabled("Hello")).toBe(false);
		finishOld(result === "success" ? Response.json({ FileVersion: 1, Enabled: { Hello: true } })
			: new Response(null, { status: 503 }));
		const outcome = await Promise.allSettled([oldLoad]);
		expect({ status: outcome[0]?.status, enabled: state.IsEnabled("Hello") }).toEqual({ status: "fulfilled", enabled: false });
		await expect(oldLoad).resolves.toBe(false);
	} finally {
		finishOld(new Response(null, { status: 503 }));
		await Promise.allSettled([oldLoad]);
	}
});
