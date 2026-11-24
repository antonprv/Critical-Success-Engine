/** @vitest-environment node */
import { afterEach, expect, it, vi } from "vitest";
import { CheckInput, InputFile } from "../Source/PreferencesData";

afterEach(() => { vi.unstubAllGlobals(); });

it("creates the draft once and uses the created text as the next write revision", async () => {
	const path = "Content/Input/Game.input.json";
	const fetch = vi.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(Response.json({ Path: path }))
		.mockResolvedValueOnce(Response.json({ Path: path }));
	vi.stubGlobal("fetch", fetch);
	const file = InputFile(path);
	expect(file.Dirty).toBe(true);
	await file.Save();
	const [endpoint, create] = fetch.mock.calls[0]!;
	expect(endpoint).toBe("/cse-create");
	expect(create?.method).toBe("POST");
	const created = JSON.parse(create?.body as string);
	expect(created).toMatchObject({ Path: path });
	expect(created).not.toHaveProperty("Expected");
	expect(JSON.parse(created.Text)).toEqual(file.Value);
	expect(file.Dirty).toBe(false);

	file.Value.Name = "Game";
	await file.Save();
	const [updateEndpoint, update] = fetch.mock.calls[1]!;
	expect(updateEndpoint).toBe("/cse-text");
	expect(JSON.parse(update?.body as string)).toMatchObject({ Path: path, Expected: created.Text });
	expect(file.Dirty).toBe(false);
});

it("keeps an uncreated draft on unsuccessful or mismatched host responses", async () => {
	const path = "Content/Input/Game.input.json";
	const fetch = vi.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(Response.json({ Error: "Already exists" }, { status: 409 }))
		.mockResolvedValueOnce(Response.json({ Path: "Content/Input/Other.input.json" }));
	vi.stubGlobal("fetch", fetch);
	const file = InputFile(path);
	file.Value.Name = "Authored";
	await expect(file.Save()).rejects.toThrow("Already exists");
	await expect(file.Save()).rejects.toThrow("The settings could not be created.");
	expect(file.Value.Name).toBe("Authored");
	expect(file.Dirty).toBe(true);
	expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual(["/cse-create", "/cse-create"]);
});

it("rejects blank names before writing and accepts authored mouse and controller codes", async () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const file = InputFile("Content/Input/Game.input.json");
	const map = file.Value.ActionMaps[0]!;
	map.Actions.push({
		Name: "Look", Label: "Look", Category: "Camera",
		Default: { Keyboard: ["KeyW", ""], Gamepad: "Pad:A", Additional: ["Mouse:X-", "Pad:RightStickUp"] },
	});
	expect(CheckInput(JSON.stringify(file.Value)).ActionMaps[0]!.Actions[0]!.Default)
		.toEqual(map.Actions[0]!.Default);
	file.Value.Name = " ";
	await expect(file.Save()).rejects.toThrow("Give each input file, map and action a name.");
	file.Value.Name = "Game";
	map.Name = " ";
	file.Value.DefaultMap = " ";
	await expect(file.Save()).rejects.toThrow("Give each input file, map and action a name.");
	map.Name = "Default";
	file.Value.DefaultMap = "Default";
	map.Actions[0]!.Name = " ";
	await expect(file.Save()).rejects.toThrow("Give each input file, map and action a name.");
	expect(fetch).not.toHaveBeenCalled();
});
