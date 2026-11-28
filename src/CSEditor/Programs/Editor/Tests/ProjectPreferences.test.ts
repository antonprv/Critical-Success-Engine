import { DialogService, MessageBoxResult, NewLayout, ProjectWidgets, CSUiDocument, type ButtonController, type CheckBoxController, type ProjectComponentController, type TextBoxController, type WindowController } from "@cse/ui";
import { flushPromises } from "@vue/test-utils";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { Preferences, type PreferencesHost } from "../Source/Preferences";
import { GraphicsPath, DefaultGraphics } from "../Source/PreferencesData";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";

it("uses the canonical preferences constructor", async () => {
	const api = await import("../Source/Preferences");
	expect(api.Preferences).toBe(api.CSPreferences);
	expect(api.CSPreferences.name).toBe("CSPreferences");
});

afterEach(() => { vi.unstubAllGlobals(); });

it("renames a discovered map without changing its ID or entities", async () => {
	const path = "Content/Maps/Arena.csemap";
	const unchanged = "Content/Maps/Other.csemap";
	const damaged = "Content/Maps/Damaged.csemap";
	const map = { version: 1, id: "arena", name: "Arena", description: "", entities: [] };
	const original = JSON.stringify(map);
	const writes = vi.fn();
	vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			writes(JSON.parse(init.body as string));
			return Response.json({ Path: path });
		}
		if (url === "/cse-project.json") return Response.json({ Name: "Game", Content: [path, unchanged, damaged, GraphicsPath] });
		if (url === `/cse-text?path=${encodeURIComponent(GraphicsPath)}`) return new Response(JSON.stringify(DefaultGraphics));
		if (url === `/cse-text?path=${encodeURIComponent(path)}`) return new Response(original);
		if (url === `/cse-text?path=${encodeURIComponent(unchanged)}`) return Response.json({ ...map, id: "other" });
		if (url === `/cse-text?path=${encodeURIComponent(damaged)}`) return new Response("{");
		throw new Error(`Unexpected request: ${url}`);
	}));
	const { doc, preferences } = OpenPreferences();
	await flushPromises();
	const name = doc.Controller<TextBoxController>("MapName");
	expect(name.Value).toBe("Arena");
	name.Input("Training Arena");
	expect(await preferences.Save()).toBe(true);
	const [write] = writes.mock.calls[0]!;
	expect(writes).toHaveBeenCalledOnce();
	expect(write).toMatchObject({ Path: path, Expected: original });
	expect(JSON.parse(write.Text)).toEqual({ ...map, name: "Training Arena" });
});

it("drops an unfinished map draft when project preferences are dismissed", async () => {
	const path = "Content/Maps/Arena.csemap";
	const fetch = vi.fn(async (url: string) => url === "/cse-project.json"
		? Response.json({ Name: "Game", Content: [path] })
		: Response.json({ version: 1, id: "arena", name: "Arena", description: "", entities: [] }));
	vi.stubGlobal("fetch", fetch);
	const { doc, dialogs } = OpenPreferences();
	await flushPromises();
	const name = doc.Controller<TextBoxController>("MapName");
	name.Input("Draft");
	doc.Controller<ButtonController>("ResetPreferences").PerformClick();
	expect(name.Value).toBe("Arena");
	name.Input("Discarded");
	expect(doc.Close()).toBe(false);
	dialogs.Open.at(-1)?.MessageBox?.Choose(MessageBoxResult.No);
	await flushPromises();
	expect(doc.Closed).toBe(true);
	expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not publish a map list after project preferences close", async () => {
	const path = "Content/Maps/Arena.csemap";
	let finish!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => { finish = resolve; });
	const fetch = vi.fn(async (url: string) => url === "/cse-project.json"
		? Response.json({ Name: "Game", Content: [path] }) : pending);
	const loadPlugins = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const { doc } = OpenPreferences({ LoadPlugins: loadPlugins });
	await flushPromises();
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(doc.Close()).toBe(true);
	finish(Response.json({ version: 1, id: "arena", name: "Arena", description: "", entities: [] }));
	await flushPromises();
	expect(loadPlugins).not.toHaveBeenCalled();
});

function OpenPreferences(overrides: Partial<PreferencesHost> = {}, kind: "Project" | "Editor" = "Project") {
	const dialogs = new DialogService();
	const owner = new CSUiDocument(NewLayout("Owner"), {
		Dialogs: dialogs,
		Widgets: ProjectWidgets({
			"InputMapsPanel.vue": { default: InputMapsPanel },
			"KeymapPanel.vue": { default: KeymapPanel },
			"PreferencesTabs.vue": { default: PreferencesTabs },
			"ProjectPluginsPanel.vue": { default: ProjectPluginsPanel },
		}),
	});
	const preferences = new Preferences(owner, kind, {
		FontSize: 14, UiScale: 100, Keymap: "{}", Palette: [],
		SaveEditor: vi.fn(), LoadPlugins: vi.fn(), Plugins: () => [], TogglePlugin: vi.fn(),
		...overrides,
	});
	const doc = preferences.Document;
	onTestFinished(async () => {
		for (const { Document, MessageBox } of [...dialogs.Open].reverse()) {
			if (MessageBox) {
				const result = MessageBox.Results.includes(MessageBoxResult.Cancel)
					? MessageBoxResult.Cancel : MessageBox.Results[0]!;
				MessageBox.Choose(result);
			}
			if (Document && !Document.Close()) dialogs.Open.at(-1)?.MessageBox?.Choose(MessageBoxResult.No);
		}
		await flushPromises();
		owner.Dispose();
	});
	return { preferences, doc, dialogs };
}

it("cancels the frame request if editor preferences close before their titlebar mounts", () => {
	const schedule = vi.fn().mockReturnValue(17);
	const cancel = vi.fn();
	vi.stubGlobal("requestAnimationFrame", schedule);
	vi.stubGlobal("cancelAnimationFrame", cancel);
	const { doc, dialogs } = OpenPreferences({}, "Editor");
	expect(schedule).toHaveBeenCalledOnce();
	expect(doc.Close()).toBe(true);
	expect(dialogs.Open).toHaveLength(0);
	expect(cancel).toHaveBeenCalledExactlyOnceWith(17);
});

it("places the editor buttons only when the full titlebar is available", async () => {
	const root = document.createElement("div");
	root.dataset["name"] = "PreferencesWindow";
	document.body.append(root);
	onTestFinished(() => root.remove());
	const { doc } = OpenPreferences({}, "Editor");
	expect(root.classList.contains("editor-preferences-window")).toBe(true);
	root.innerHTML = '<header class="win-window__titlebar"><button class="win-window__button--close"></button></header><button data-name="SavePreferences"></button><button data-name="ResetPreferences"></button>';
	await flushPromises();
	const titlebar = root.querySelector("header")!;
	expect(Array.from(titlebar.children, element => (element as HTMLElement).dataset["name"]))
		.toEqual(["ResetPreferences", "SavePreferences", undefined]);
	expect(doc.Close()).toBe(true);
	const save = titlebar.querySelector("[data-name='SavePreferences']")!;
	root.append(save);
	await flushPromises();
	expect(save.parentElement).toBe(root);
});

it("resets a palette entry with no saved value to unchecked", () => {
	vi.stubGlobal("requestAnimationFrame", vi.fn().mockReturnValue(17));
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	const palette: PreferencesHost["Palette"] = [];
	const { doc } = OpenPreferences({ Palette: palette }, "Editor");
	const code = doc.Controller<CheckBoxController>("PaletteCode");
	palette.push({ Id: "Code", Label: "Code", On: true });
	code.Checked = true;
	doc.Controller<ButtonController>("ResetPreferences").PerformClick();
	expect(code.Checked).toBe(false);
	expect(doc.Close()).toBe(true);
});

it("validates all project drafts before writing and leaves them editable after a rejected save", async () => {
	const inputPath = "Content/Input/Game.input.json";
	const input = { FileVersion: 1, Name: "Game", DefaultMap: "Run", ActionMaps: [{ Name: "Run", Actions: [] }] };
	const graphics = JSON.stringify({ ...DefaultGraphics, Antialias: "off" });
	const original = JSON.stringify(input);
	const writes = vi.fn();
	let completeGraphicsWrite: (() => void) | undefined;
	vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const body = JSON.parse(init.body as string);
			writes(body);
			if (body.Path === GraphicsPath) {
				await new Promise<void>(resolve => { completeGraphicsWrite = resolve; });
			}
			return Response.json({ Path: body.Path });
		}
		if (url === "/cse-project.json") return Response.json({ Name: "Game", Content: [GraphicsPath, inputPath] });
		if (url === `/cse-text?path=${encodeURIComponent(GraphicsPath)}`) return new Response(graphics);
		if (url === `/cse-text?path=${encodeURIComponent(inputPath)}`) return new Response(original);
		throw new Error(`Unexpected request: ${url}`);
	}));
	const loadPlugins = vi.fn().mockResolvedValue(undefined);
	const { preferences, doc, dialogs } = OpenPreferences({ LoadPlugins: loadPlugins });
	expect(await preferences.Save()).toBe(false);
	await flushPromises();
	expect(loadPlugins).toHaveBeenCalledExactlyOnceWith([GraphicsPath, inputPath]);

	const save = doc.Controller<ButtonController>("SavePreferences");
	const inputs = doc.Controller<{ Events: { Emit(event: "change", value: string): void } }>("InputMaps");
	const ChangeDraft = (name: string) => inputs.Events.Emit("change", JSON.stringify([
		{ Path: inputPath, Value: { ...input, Name: name } },
		{ Path: "Content/Input/Unloaded.input.json", Value: input },
	]));
	doc.Controller<CheckBoxController>("Shadows").Toggle();
	ChangeDraft(" ");
	expect(await preferences.Save()).toBe(false);
	expect(writes).not.toHaveBeenCalled();
	expect(save.Enabled).toBe(true);
	const notice = dialogs.Open.at(-1)?.MessageBox;
	expect(notice?.Text).toBe("Give each input file, map and action a name.");
	notice!.Choose(MessageBoxResult.Ok);

	ChangeDraft("Authored");
	const pending = preferences.Save();
	await vi.waitFor(() => expect(completeGraphicsWrite).toBeDefined());
	try {
		expect(save.Enabled).toBe(false);
		expect(await preferences.Save()).toBe(false);
		doc.Controller<ButtonController>("ResetPreferences").PerformClick();
		expect(doc.Close()).toBe(false);
		expect(dialogs.Open).toHaveLength(1);
	} finally {
		completeGraphicsWrite?.();
	}
	expect(await pending).toBe(true);
	expect(writes).toHaveBeenCalledTimes(2);
	expect(writes).toHaveBeenNthCalledWith(1, expect.objectContaining({ Path: GraphicsPath, Expected: graphics, Text: expect.stringContaining('"off"') }));
	expect(writes).toHaveBeenNthCalledWith(2, expect.objectContaining({ Path: inputPath, Expected: original, Text: expect.stringContaining("Authored") }));
	expect(await preferences.Save()).toBe(true);
	expect(writes).toHaveBeenCalledTimes(2);

	ChangeDraft("Discarded");
	const shadows = doc.Controller<CheckBoxController>("Shadows");
	shadows.Toggle();
	doc.Controller<ButtonController>("ResetPreferences").PerformClick();
	expect(shadows.Checked).toBe(!DefaultGraphics.Shadows);
	expect(doc.Controller<ProjectComponentController>("InputMaps").Properties["value"])
		.toBe(JSON.stringify([{ Path: inputPath, Value: { ...input, Name: "Authored" } }]));
	expect(await preferences.Save()).toBe(true);
	expect(writes).toHaveBeenCalledTimes(2);
} );

it.each(["plugins", "input", "rejection"] as const)("ignores a late %s completion after closing", async stage => {
	const path = "Content/Input/Game.input.json";
	let resolveInput!: (response: Response) => void;
	let completePlugins!: () => void;
	let rejectPlugins!: (error: Error) => void;
	const input = new Promise<Response>(resolve => { resolveInput = resolve; });
	const plugins = new Promise<void>((resolve, reject) => {
		completePlugins = resolve;
		rejectPlugins = reject;
	});
	const fetch = vi.fn((url: string) => url === "/cse-project.json"
		? Promise.resolve(Response.json({ Name: "Game", InputPaths: [path] }))
		: input);
	vi.stubGlobal("fetch", fetch);
	const load = vi.fn(() => plugins);
	const { doc, dialogs } = OpenPreferences({ LoadPlugins: load });
	await flushPromises();
	expect(load).toHaveBeenCalledOnce();
	if (stage === "input") {
		completePlugins();
		await flushPromises();
		expect(fetch).toHaveBeenCalledTimes(2);
	}
	expect(doc.Close()).toBe(true);
	if (stage === "input") resolveInput(Response.json({ Name: "Game", ActionMaps: [{ Name: "Run", Actions: [] }] }));
	else if (stage === "rejection") rejectPlugins(new Error("Plugin load failed"));
	else completePlugins();
	await flushPromises();
	expect(dialogs.Open).toHaveLength(0);
	expect(fetch).toHaveBeenCalledTimes(stage === "input" ? 2 : 1);
} );

it("keeps the dialog open on cancel or failed save and closes after a successful retry", async () => {
	const fetch = vi.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(Response.json({ Name: "Game" }))
		.mockResolvedValueOnce(Response.json({ Error: "Could not save graphics" }, { status: 409 }))
		.mockResolvedValueOnce(Response.json({ Path: GraphicsPath }));
	vi.stubGlobal("fetch", fetch);
	const { doc, dialogs } = OpenPreferences();
	await flushPromises();
	doc.Controller<ButtonController>("ResetPreferences").PerformClick();
	doc.Controller<CheckBoxController>("Shadows").Toggle();

	expect(doc.Close()).toBe(false);
	dialogs.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.Cancel);
	await flushPromises();
	expect(doc.Closed).toBe(false);
	expect(fetch).toHaveBeenCalledOnce();

	expect(doc.Close()).toBe(false);
	dialogs.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.Yes);
	await flushPromises();
	expect(doc.Closed).toBe(false);
	const failure = dialogs.Open.at(-1)!.MessageBox!;
	expect(failure.Text).toBe("Could not save graphics");
	failure.Choose(MessageBoxResult.Ok);

	expect(doc.Close()).toBe(false);
	dialogs.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.Yes);
	await flushPromises();
	expect(doc.Closed).toBe(true);
	expect(dialogs.Open).toHaveLength(0);
	expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/cse-project.json", "/cse-create", "/cse-create"]);
} );

it("keeps readable input files editable when another file fails to open", async () => {
	const good = "Content/Input/Game.input.json";
	const bad = "Content/Input/Broken.input.json";
	const input = { FileVersion: 1, Name: "Game", DefaultMap: "Run", ActionMaps: [{ Name: "Run", Actions: [] }] };
	vi.stubGlobal("fetch", vi.fn(async (url: string) => {
		if (url === "/cse-project.json") return Response.json({ Name: "Game", InputPaths: [bad, good] });
		if (url.endsWith(encodeURIComponent(good))) return Response.json(input);
		return new Response("broken input");
	}));
	const { doc, dialogs } = OpenPreferences();
	await flushPromises();
	const inputs = doc.Controller<ProjectComponentController>("InputMaps");
	expect(inputs.Properties).toMatchObject({
		ready: true, value: JSON.stringify([{ Path: good, Value: input }]),
		errors: expect.stringContaining(bad),
	});
	expect(doc.Controller<ButtonController>("SavePreferences").Enabled).toBe(true);
	expect(dialogs.Open.at(-1)?.MessageBox?.Text).toContain("Valid files remain editable");
} );

it("routes recognized project tabs and keeps the current panel on unknown values", async () => {
	vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ Name: "Game" })));
	const { doc } = OpenPreferences();
	await flushPromises();
	const tabs = doc.Controller<ProjectComponentController>("ProjectTabs");
	const pages = ["GraphicsPage", "InputPage", "PluginsPage"].map(name => doc.Controller<WindowController>(name));
	const visibility = () => pages.map(page => page.Visible);
	expect(visibility()).toEqual([true, false, false]);
	tabs.Events.Emit("change", "Input");
	expect(visibility()).toEqual([false, true, false]);
	tabs.Events.Emit("change", "Unknown");
	expect(visibility()).toEqual([false, true, false]);
	tabs.Events.Emit("change", "Plugins");
	expect(visibility()).toEqual([false, false, true]);
	tabs.Events.Emit("change", "General");
	expect(visibility()).toEqual([true, false, false]);
	const filter = doc.Controller<TextBoxController>("Filter");
	filter.SetValue("no such preference");
	expect(visibility()).toEqual([false, false, false]);
	tabs.Events.Emit("change", "Input");
	tabs.Events.Emit("change", "General");
	expect(visibility()).toEqual([false, false, false]);
	filter.SetValue("shadows");
	expect(visibility()).toEqual([true, false, false]);
} );

it.each([
	[404, "The project could not be opened."],
	[200, "Open a project before editing its preferences."],
])("keeps saving disabled when loading the project fails with status %s", async (status, message) => {
	vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status })));
	const loadPlugins = vi.fn();
	const { preferences, doc, dialogs } = OpenPreferences({ LoadPlugins: loadPlugins });
	await flushPromises();
	expect(dialogs.Open.at(-1)?.MessageBox?.Text).toBe(message);
	expect(doc.Controller<ButtonController>("SavePreferences").Enabled).toBe(false);
	expect(await preferences.Save()).toBe(false);
	expect(loadPlugins).not.toHaveBeenCalled();
} );

it("ignores the project response if the dialog closes while loading", async () => {
	let respond!: (response: Response) => void;
	const fetch = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
	vi.stubGlobal("fetch", fetch);
	const loadPlugins = vi.fn();
	const { doc, dialogs } = OpenPreferences({ LoadPlugins: loadPlugins });
	expect(doc.Close()).toBe(true);
	respond(Response.json({ Name: "Game", Content: [GraphicsPath] }));
	await flushPromises();
	expect(dialogs.Open).toHaveLength(0);
	expect(fetch).toHaveBeenCalledExactlyOnceWith("/cse-project.json");
	expect(loadPlugins).not.toHaveBeenCalled();
} );

it("serializes plugin switches and restores the host state after a rejected switch", async () => {
	const http = vi.fn().mockResolvedValue(Response.json({ Name: "Game" }));
	vi.stubGlobal("fetch", http);
	let rejectToggle!: (error: Error) => void;
	const toggle = vi.fn(() => new Promise<void>((_, reject) => { rejectToggle = reject; }));
	const plugin = { Id: "example", Label: "Example", Version: "1", Author: "CSE", Enabled: false };
	const { preferences, doc, dialogs } = OpenPreferences({ TogglePlugin: toggle, Plugins: () => [plugin] });
	const panel = doc.Controller<ProjectComponentController>("ProjectPlugins");
	const save = doc.Controller<ButtonController>("SavePreferences");
	const payload = JSON.stringify({ Id: plugin.Id, Enabled: true });
	panel.Events.Emit("toggle", payload);
	expect(toggle).not.toHaveBeenCalled();
	await flushPromises();
	panel.Events.Emit("toggle", payload);
	panel.Events.Emit("toggle", payload);
	expect(toggle).toHaveBeenCalledExactlyOnceWith(plugin.Id, true);
	expect(panel.Properties["busy"]).toBe(true);
	expect(save.Enabled).toBe(false);
	expect(await preferences.Save()).toBe(false);
	rejectToggle(new Error("Could not enable plugin"));
	await flushPromises();
	expect(panel.Properties).toMatchObject({ ready: true, busy: false, value: JSON.stringify([plugin]) });
	expect(save.Enabled).toBe(true);
	expect(dialogs.Open.at(-1)?.MessageBox?.Text).toBe("Could not enable plugin");
	expect(http).toHaveBeenCalledExactlyOnceWith("/cse-project.json");
} );

it.each([["training", "arena"], ["deleted", "arena"], ["training", ""]])("replaces configured startup map %s with %s only after saving", async (configured, replacement) => {
	const path = "Content/Maps/Training.csemap";
	const other = "Content/Maps/Arena.csemap";
	const settings = "Content/Maps.json";
	let rejectSave = true;
	const original = JSON.stringify({ FileVersion: 1, LoadFirst: configured, Extra: true });
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		if (init?.method === "POST") return rejectSave
			? Response.json({ Error: "Map settings changed on disk." }, { status: 409 })
			: Response.json({ Path: settings });
		if (url === "/cse-project.json") return Response.json({ Name: "Game", Content: [other, path, "Content/Maps/Broken.csemap", settings, GraphicsPath] });
		if (url === `/cse-text?path=${encodeURIComponent(settings)}`) return new Response(original);
		if (url === `/cse-text?path=${encodeURIComponent(GraphicsPath)}`) return Response.json(DefaultGraphics);
		if (url.includes("Broken")) return new Response("invalid map");
		const id = url.includes("Training") ? "training" : "arena";
		return Response.json({ version: 1, id, name: id, description: "", entities: [] });
	});
	vi.stubGlobal("fetch", fetch);
	const { doc, preferences, dialogs } = OpenPreferences();
	await flushPromises();
	const first = doc.Controller<import("@cse/ui").CSComboBoxController<string>>("LoadFirst");
	expect(first.SelectedOption).toMatchObject({
		Value: configured,
		Label: configured === "training" ? path : "Missing map: deleted",
	});
	expect(first.Options.map(({ Value }) => Value)).toEqual(configured === "training"
		? ["", "arena", "training"] : ["", "arena", "training", "deleted"]);
	first.Choose(first.Options.findIndex((option) => option.Value === replacement));
	expect(await preferences.Save()).toBe(false);
	expect(dialogs.Open.at(-1)?.MessageBox?.Text).toBe("Map settings changed on disk.");
	expect(first.SelectedOption?.Value).toBe(replacement);
	rejectSave = false;
	expect(await preferences.Save()).toBe(true);
	expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
	const post = fetch.mock.calls.filter(([, init]) => init?.method === "POST").at(-1);
	expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ Path: settings, Expected: original,
		Text: expect.any(String),
	});
	expect(JSON.parse(JSON.parse(String(post?.[1]?.body)).Text)).toMatchObject({ LoadFirst: replacement, Extra: true });
	if (configured === "deleted") {
		first.Choose(first.Options.findIndex(({ Value }) => Value === configured));
		expect(await preferences.Save()).toBe(false);
		expect(dialogs.Open.at(-1)?.MessageBox?.Text).toBe("Select an available startup map.");
		expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);

		// The option list can be cleared while its old selection index remains.
		first.Options.splice(0);
		expect(first.SelectedOption).toBeNull();
		expect(await preferences.Save()).toBe(true);
		const automatic = fetch.mock.calls.filter(([, init]) => init?.method === "POST").at(-1);
		expect(JSON.parse(JSON.parse(String(automatic?.[1]?.body)).Text).LoadFirst).toBe("");
	}
});

it("ignores startup map data that arrives after preferences close", async () => {
	const map = "Content/Maps/Arena.csemap";
	let respond!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => { respond = resolve; });
	const fetch = vi.fn((url: string) => url === "/cse-project.json"
		? Promise.resolve(Response.json({ Name: "Game", Content: [map] }))
		: pending);
	vi.stubGlobal("fetch", fetch);
	const loadPlugins = vi.fn();
	const { doc, dialogs } = OpenPreferences({ LoadPlugins: loadPlugins });
	await flushPromises();
	expect(fetch).toHaveBeenCalledWith(`/cse-text?path=${encodeURIComponent(map)}`);
	const first = doc.Controller<import("@cse/ui").CSComboBoxController<string>>("LoadFirst");
	const options = [...first.Options];
	expect(doc.Close()).toBe(true);
	respond(Response.json({ version: 1, id: "arena", name: "Arena", description: "", entities: [] }));
	await flushPromises();
	expect(first.Options).toEqual(options);
	expect(loadPlugins).not.toHaveBeenCalled();
	expect(dialogs.Open).toHaveLength(0);
});
