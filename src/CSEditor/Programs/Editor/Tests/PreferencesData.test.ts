// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import { CheckInput, InputFile } from "../Source/PreferencesData";
import { ParseGraphicsPreferences } from "../../../../CSEngine/Core/Source/Engine/Projects/GraphicsPreferences";
import { ParseLayout, ProjectWidgets } from "@cse/ui";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import editorPreferences from "../Content/UI/EditorPreferences.ui.json?raw";
import projectPreferences from "../Content/UI/ProjectPreferences.ui.json?raw";

it("uses the canonical preference file constructor", async () => {
	const api = await import("../Source/PreferencesData");
	expect(api.PreferenceFile).toBe(api.CSPreferenceFile);
	expect(api.CSPreferenceFile.name).toBe("CSPreferenceFile");
});

afterEach(() => vi.unstubAllGlobals());

it("loads both preference documents through the shared designer parser", () => {
	expect(ParseLayout(editorPreferences, ProjectWidgets({ "KeymapPanel.vue": { default: KeymapPanel } })).Name).toBe("Editor Preferences");
	expect(ParseLayout(projectPreferences, ProjectWidgets({ "PreferencesTabs.vue": { default: PreferencesTabs }, "InputMapsPanel.vue": { default: InputMapsPanel }, "ProjectPluginsPanel.vue": { default: ProjectPluginsPanel } })).Name).toBe("Project Preferences");
});

it("preserves unknown input fields and the original text until an action is edited", async () => {
	const raw = { FileVersion: 1, Name: "Game", DefaultMap: "OnFoot", Extra: { Keep: true }, ActionMaps: [{ Name: "OnFoot", Metadata: 8, Actions: [{ Name: "Jump", Label: "Jump", Category: "Movement", Default: { Keyboard: ["Space", ""], Gamepad: "Pad:A", Extra: 3 }, Plugin: "keep" }] }] };
	const original = JSON.stringify(raw, null, 4);
	const post = vi.fn();
	vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
		if (!init) return new Response(original);
		post(JSON.parse(init.body as string));
		return Response.json({ Path: "Content/Input/Game.input.json" });
	}));
	const file = InputFile("Content/Input/Game.input.json");
	await file.Load();
	expect(file.Dirty).toBe(false);
	file.Value.ActionMaps[0]!.Actions[0]!.Default.Keyboard[0] = "KeyJ";
	file.Revert();
	expect(file.Value.ActionMaps[0]!.Actions[0]!.Default.Keyboard[0]).toBe("Space");
	expect(file.Dirty).toBe(false);
	file.Value.ActionMaps[0]!.Actions[0]!.Default.Keyboard[0] = "KeyJ";
	await file.Save();
	const body = post.mock.calls[0]![0] as { Text: string; Expected: string; };
	expect(body.Expected).toBe(original);
	expect(JSON.parse(body.Text)).toMatchObject({ Extra: { Keep: true }, ActionMaps: [{ Metadata: 8, Actions: [{ Plugin: "keep", Default: { Keyboard: ["KeyJ", ""], Extra: 3 } }] }] });
	expect(file.Dirty).toBe(false);
});

it("keeps the draft and expected revision after a concurrent disk edit", async () => {
	const raw = { FileVersion: 1, Name: "Game", DefaultMap: "Map", ActionMaps: [{ Name: "Map", Actions: [] }] };
	vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => init ? Response.json({ Error: "The file changed on disk. Reopen it before saving." }, { status: 409 }) : new Response(JSON.stringify(raw))));
	const file = InputFile("Content/Input/Game.input.json");
	await file.Load(); file.Value.Name = "Edited";
	await expect(file.Save()).rejects.toThrow("changed on disk");
	expect(file.Value.Name).toBe("Edited"); expect(file.Dirty).toBe(true);
});

it("rejects duplicate actions, invalid bindings and unsupported graphics before writing", () => {
	const action = { Name: "Jump", Default: { Keyboard: ["Space", ""], Gamepad: "" } };
	const raw = { Name: "Game", DefaultMap: "Map", ActionMaps: [{ Name: "Map", Actions: [action, action] }] };
	expect(() => CheckInput(JSON.stringify(raw))).toThrow("two actions");
	raw.ActionMaps[0]!.Actions = [{ ...action, Default: { Keyboard: ["bad code", ""], Gamepad: "" } }];
	expect(() => CheckInput(JSON.stringify(raw))).toThrow("key code");
	expect(() => ParseGraphicsPreferences('{"FileVersion":1,"Antialias":"msaa","Shadows":true,"SdfOcclusion":true}')).toThrow("damaged");
});

it("keeps the draft when there is no saved revision to revert to", () => {
	const file = InputFile("Content/Input/Game.input.json");
	file.Value.Name = "Unsaved";
	file.Revert();
	expect(file.Value.Name).toBe("Unsaved");
	expect(file.Dirty).toBe(true);
});
