import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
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
