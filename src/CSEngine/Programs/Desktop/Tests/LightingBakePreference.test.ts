import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { LightingBakePreference } from "../Source/Main/LightingBakePreference";
import { LightingBakeChannels, RegisterLightingBakeIpc } from "../Source/Main/Ipc";

it("stores the lighting bake mode across instances and isolates desktop profiles", () => {
	const root = mkdtempSync(join(tmpdir(), "cse-lighting-preference-"));
	const profile = join(root, "profile");
	try {
		const preference = new LightingBakePreference(profile);
		expect(preference.Read()).toBe(false);
		preference.Write(true);
		const reopened = new LightingBakePreference(profile);
		expect(reopened.Read()).toBe(true);
		expect(new LightingBakePreference(join(root, "other")).Read()).toBe(false);
		expect(() => reopened.Write("true" as unknown as boolean)).toThrow(TypeError);
		expect(reopened.Read()).toBe(true);
		reopened.Write(false);
		expect(preference.Read()).toBe(false);
		const files = readdirSync(profile);
		expect(files).toEqual(["editor-lighting-bake-mode"]);
		writeFileSync(join(profile, files[0]!), "malformed");
		expect(preference.Read()).toBe(false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("reads and writes the same profile through fresh IPC registrations", async () => {
	const profile = mkdtempSync(join(tmpdir(), "cse-lighting-ipc-"));
	const register = () => {
		const handlers = new Map<string, (...args: unknown[]) => unknown>();
		RegisterLightingBakeIpc({ handle: (channel, handler) => {
			handlers.set(channel, handler as (...args: unknown[]) => unknown);
		} }, new LightingBakePreference(profile));
		return handlers;
	};
	try {
		const first = register();
		expect(await first.get(LightingBakeChannels.Write)!(null, true)).toMatchObject({ ok: true });
		const reopened = register();
		expect(await reopened.get(LightingBakeChannels.Read)!(null)).toEqual({ ok: true, value: true });
		expect(await reopened.get(LightingBakeChannels.Write)!(null, "false")).toMatchObject({ ok: false });
		expect(await reopened.get(LightingBakeChannels.Read)!(null)).toEqual({ ok: true, value: true });
	} finally {
		rmSync(profile, { recursive: true, force: true });
	}
});

it("reports a profile read failure instead of treating it as a missing preference", () => {
	const profile = mkdtempSync(join(tmpdir(), "cse-lighting-invalid-profile-"));
	try {
		mkdirSync(join(profile, "editor-lighting-bake-mode"));
		expect(() => new LightingBakePreference(profile).Read()).toThrow();
	} finally {
		rmSync(profile, { recursive: true, force: true });
	}
});

it("forwards the preload's lighting preference to the main process", async () => {
	const invoke = vi.fn(async (channel: string) => ({
		ok: true, value: channel === LightingBakeChannels.Read ? true : undefined,
	}));
	const exposeInMainWorld = vi.fn();
	vi.doMock("electron", () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer: { invoke } }));
	try {
		await import("../Source/Preload/Preload");
		expect(exposeInMainWorld).toHaveBeenCalledWith("cse", expect.objectContaining({
			lightingBake: { Read: expect.any(Function), Write: expect.any(Function) },
		}));
		const cse = exposeInMainWorld.mock.calls.find(([key]) => key === "cse");
		const { lightingBake } = cse![1] as {
			lightingBake: { Read(): Promise<boolean>; Write(continuous: boolean): Promise<void>; };
		};
		await expect(lightingBake.Read()).resolves.toBe(true);
		await expect(lightingBake.Write(false)).resolves.toBeUndefined();
		expect(invoke.mock.calls).toEqual([[LightingBakeChannels.Read], [LightingBakeChannels.Write, false]]);
	} finally {
		vi.doUnmock("electron");
	}
});
