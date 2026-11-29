// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { IsEmbeddedInWindow, ParseLayout, CSUiManager, EWidgetType, type ButtonController, type ComboBoxController, type LabelController, type LayoutNode, type ListViewController, type TextBoxController } from "@cse/ui";
import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import BrowserText from "../Content/ProjectBrowser.ui.json?raw";
import NewProjectText from "../Content/NewProject.ui.json?raw";
import { MemoryProjectsApi, type ProjectRow, type TemplateRow } from "../Source/Api";
import { BrowserId, NewProjectId, ProjectBrowser } from "../Source/ProjectBrowser";
import { ThemeChoices } from "../Source/Themes";

const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0)); await nextTick(); };

const Templates: TemplateRow[] = [
	{ Name: "Blank", Title: "Blank", Description: "A ball and a floor.", Genre: "Blank" },
	{ Name: "FirstPerson", Title: "First Person", Description: "A character room.", Genre: "FirstPerson" },
	{ Name: "CoinHunt", Title: "Coin Hunt", Description: "Collect the coins.", Genre: "Collectathon" },
	{ Name: "Arena", Title: "Arena", Description: "Another first person game.", Genre: "FirstPerson" },
];
const Project = (Name: string, Exists = true, Template = "Blank"): ProjectRow => ({ Name, File: `/games/${Name}/${Name}.cseproject`, Template, Genre: "Blank", LastOpened: "", Exists });

async function Make(projects: ProjectRow[] = [Project("Starfall"), Project("Lost", false)]) {
	const documents: Record<string, string> = { [BrowserId]: BrowserText, [NewProjectId]: NewProjectText };
	const manager = new CSUiManager({ Manifest: { FileVersion: 1, Documents: Object.keys(documents).map((id) => ({ Id: id, Path: id, Script: "" })) }, Load: async (path) => documents[path]! });
	const api = new MemoryProjectsApi(projects, Templates, "/home/anton/Games");
	const wear = vi.fn();
	const browser = new ProjectBrowser(manager, api, wear, 5);
	await browser.Start();
	const doc = (id: string) => manager.Get(id)!;
	const rows = (id: string, list: string) => doc(id).Controller<ListViewController<{ text: string; }>>(list).Items.map((i) => i.text);
	const pick = (id: string, list: string, index: number) => doc(id).Controller<ListViewController<{ text: string; }>>(list).Select([index]);
	const press = async (id: string, button: string) => { doc(id).Controller<ButtonController>(button).PerformClick(); await settle(); };
	const enabled = (id: string, button: string) => doc(id).Controller<ButtonController>(button).Enabled;
	const label = (id: string, name: string) => doc(id).Controller<LabelController>(name).Label;
	const type = async (id: string, box: string, text: string) => { doc(id).Controller<TextBoxController>(box).SetValue(text); await settle(); };
	return { manager, api, wear, browser, doc, rows, pick, press, enabled, label, type };
}

describe("the project browser", () => {
	it("registers an existing project, selects it, and handles cancellation and errors", async () => {
		const made = await Make();
		await made.press(BrowserId, "RegisterButton");
		expect(made.rows(BrowserId, "Projects")).toHaveLength(2);
		made.api.NextFile = "C:\\games\\Moon.CSEPROJECT";
		await made.press(BrowserId, "RegisterButton");
		expect(made.rows(BrowserId, "Projects")[0]).toContain("Moon - no template");
		expect(made.enabled(BrowserId, "OpenButton")).toBe(true);
		expect(made.enabled(BrowserId, "EditorButton")).toBe(true);
		expect(made.label(BrowserId, "Status")).toContain("Moon is listed");
		await made.press(BrowserId, "RegisterButton");
		expect(made.rows(BrowserId, "Projects")).toHaveLength(3);
		made.api.NextFile = "/games/not-a-project.txt";
		await made.press(BrowserId, "RegisterButton");
		expect(made.label(BrowserId, "Status")).toContain("The project was not added:");
		expect(made.rows(BrowserId, "Projects")).toHaveLength(3);
	});
	it("lists the projects the tools know (a missing one is marked); Open and Remove wait for a pick", async () => {
		const { rows, enabled } = await Make();
		expect(rows(BrowserId, "Projects")).toEqual([
			"Starfall - Blank (Blank) - /games/Starfall/Starfall.cseproject",
			"Lost - Blank (Blank) - /games/Lost/Lost.cseproject [missing]",
		]);
		expect([enabled(BrowserId, "EditorButton"), enabled(BrowserId, "OpenButton"), enabled(BrowserId, "RemoveButton")]).toEqual([false, false, false]);
	});

	it("a project made without a template says so", async () => {
		const { rows } = await Make([Project("Handmade", true, "")]);
		expect(rows(BrowserId, "Projects")).toEqual(["Handmade - no template (Blank) - /games/Handmade/Handmade.cseproject"]);
	});

	it("opens a project in the UI Designer; a missing one can only be removed from the list (its files are kept)", async () => {
		const { api, doc, pick, press, enabled, label, rows } = await Make();
		pick(BrowserId, "Projects", 0);
		expect(enabled(BrowserId, "OpenButton")).toBe(true);
		expect(enabled(BrowserId, "EditorButton")).toBe(true);
		expect(doc(BrowserId).Controller<ButtonController>("NewButton").IsDefault).toBe(true);
		expect(doc(BrowserId).Controller<ButtonController>("EditorButton").IsDefault).toBe(true);
		expect(doc(BrowserId).Controller<ButtonController>("EditorButton").Label).toBe("Open in editor");
		await press(BrowserId, "OpenButton");
		expect(api.Opened).toEqual(["/games/Starfall/Starfall.cseproject"]);
		expect(label(BrowserId, "Status")).toBe("Opening Starfall in the UI Designer.");
		await press(BrowserId, "EditorButton");
		expect(api.Edited).toEqual(["/games/Starfall/Starfall.cseproject"]);
		expect(label(BrowserId, "Status")).toBe("Starfall is open in the editor.");
		pick(BrowserId, "Projects", 1);
		expect([enabled(BrowserId, "EditorButton"), enabled(BrowserId, "OpenButton"), enabled(BrowserId, "RemoveButton")]).toEqual([false, false, true]);
		await press(BrowserId, "RemoveButton");
		expect(rows(BrowserId, "Projects")).toHaveLength(1);
		expect(label(BrowserId, "Status")).toBe("Lost is no longer listed (its files are kept).");
	});

	it("says when the editor is opening, and keeps a failure on the status line", async () => {
		const made = await Make();
		made.pick(BrowserId, "Projects", 0);
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		made.api.OpenInEditor = async (file: string) => { await gate; made.api.Edited.push(file); };
		made.doc(BrowserId).Controller<ButtonController>("EditorButton").PerformClick();
		expect(made.label(BrowserId, "Status")).toBe("Opening Starfall in the editor...");
		release();
		await settle();
		expect(made.api.Edited).toEqual(["/games/Starfall/Starfall.cseproject"]);
		made.api.OpenInEditor = async () => { throw new Error("vite missing"); };
		made.doc(BrowserId).Controller<ButtonController>("EditorButton").PerformClick();
		await settle();
		expect(made.label(BrowserId, "Status")).toBe("Starfall did not open in the editor: vite missing");
	});

	it("wears every theme of the toolkit: the classic ones and Tailwind light and dark; it starts on the given one", async () => {
		const { doc, wear } = await Make();
		const theme = doc(BrowserId).Controller<ComboBoxController<number>>("Theme");
		expect(theme.Options.map((o) => o.Label)).toEqual(ThemeChoices.map((c) => c.Label));
		expect(ThemeChoices.some((choice) => choice.Label === "Babylon (dark)")).toBe(true);
		expect(theme.SelectedIndex).toBe(5);
		const dark = ThemeChoices.findIndex((choice) => choice.Label === "Bootstrap (dark)");
		theme.Choose(dark);
		expect(wear).toHaveBeenLastCalledWith(ThemeChoices[dark]);
		expect(ThemeChoices[dark]!.Tailwind.Dark).toBe(true);
	});
});

describe("the project browser: a new project", () => {
	async function Dialog() {
		const made = await Make();
		await made.press(BrowserId, "NewButton");
		return made;
	}

	it("offers the genres of the templates, then the templates of the chosen genre, each with its description; the default folder", async () => {
		const { doc, rows, pick, label } = await Dialog();
		const genre = doc(NewProjectId).Controller<ComboBoxController<number>>("Genre");
		expect(genre.Options.map((o) => o.Label)).toEqual(["All genres", "Blank", "FirstPerson", "Collectathon"]);
		expect(rows(NewProjectId, "Templates")).toEqual(["Blank", "First Person", "Coin Hunt", "Arena"]);
		expect(label(NewProjectId, "Description")).toBe("A ball and a floor.");
		genre.Choose(2);
		await settle();
		expect(rows(NewProjectId, "Templates")).toEqual(["First Person", "Arena"]);
		pick(NewProjectId, "Templates", 1);
		expect(label(NewProjectId, "Description")).toBe("Another first person game.");
		expect(doc(NewProjectId).Controller<TextBoxController>("Location").Value).toBe("/home/anton/Games");
	});

	it("says what stands in the way, as the player types: a name, a valid one, a free one, a folder", async () => {
		const { type, label, enabled } = await Dialog();
		await settle();
		expect([label(NewProjectId, "Problem"), enabled(NewProjectId, "CreateButton")]).toEqual(["Name the project.", false]);
		await type(NewProjectId, "Name", "2Fast");
		expect(label(NewProjectId, "Problem")).toBe('"2Fast" must start with a letter and hold only letters, digits and _');
		await type(NewProjectId, "Name", "Starfall");
		expect(label(NewProjectId, "Problem")).toBe("There is a project called Starfall already");
		await type(NewProjectId, "Name", "Moonrise");
		expect([label(NewProjectId, "Problem"), enabled(NewProjectId, "CreateButton")]).toEqual(["", true]);
		await type(NewProjectId, "Location", "");
		expect(label(NewProjectId, "Problem")).toBe("Choose where it goes.");
	});

	it("Browse... takes the folder chosen in the system's dialog (cancelled: the folder stays)", async () => {
		const { api, press, doc } = await Dialog();
		await press(NewProjectId, "BrowseButton");
		expect(doc(NewProjectId).Controller<TextBoxController>("Location").Value).toBe("/home/anton/Games");
		api.NextFolder = "/mnt/fast";
		await press(NewProjectId, "BrowseButton");
		expect(doc(NewProjectId).Controller<TextBoxController>("Location").Value).toBe("/mnt/fast");
	});

	it("Create makes the project from the template, closes, lists and picks it; a failure stays in the dialog, said", async () => {
		const { api, manager, type, press, rows, label, doc } = await Dialog();
		await type(NewProjectId, "Name", "Moonrise");
		const create = vi.spyOn(api, "Create");
		await press(NewProjectId, "CreateButton");
		expect(create).toHaveBeenCalledWith({ Template: "Blank", Name: "Moonrise", Location: "/home/anton/Games" });
		expect(manager.IsShown(NewProjectId)).toBe(false);
		expect(rows(BrowserId, "Projects")[0]).toBe("Moonrise - Blank (Blank) - /home/anton/Games/Moonrise/Moonrise.cseproject");
		expect(doc(BrowserId).Controller<ListViewController<{ text: string; }>>("Projects").SelectedIndices).toEqual(new Set([0]));
		expect(label(BrowserId, "Status")).toBe("Created Moonrise: the engine and the tools know it now.");

		await press(BrowserId, "NewButton");
		await type(NewProjectId, "Name", "Comet");
		create.mockClear();
		doc(NewProjectId).Controller<TextBoxController>("Name").SetValue("bad name"); // changed, and Create pressed before the check could disable it
		await press(NewProjectId, "CreateButton");
		expect(create).not.toHaveBeenCalled();
		expect(label(NewProjectId, "Problem")).toContain("must start with a letter");
		await type(NewProjectId, "Name", "Comet");
		create.mockRejectedValueOnce(new Error("/home/anton/Games/Comet already exists"));
		await press(NewProjectId, "CreateButton");
		expect([manager.IsShown(NewProjectId), label(NewProjectId, "Problem")]).toEqual([true, "/home/anton/Games/Comet already exists"]);
		await press(NewProjectId, "CancelButton");
		expect(manager.IsShown(NewProjectId)).toBe(false);
	});

	it("with no template to pick (a genre without one), it says so", async () => {
		const { browser, manager, api, label } = await Make();
		vi.spyOn(api, "Templates").mockResolvedValue([]);
		manager.Get(BrowserId)!.Controller<ButtonController>("NewButton").PerformClick();
		await settle();
		expect(label(NewProjectId, "Problem")).toBe("Pick a template.");
		expect(browser).toBeDefined();
	});
});

describe("the in-memory host (a plain browser, tests)", () => {
	it("creates, refuses a bad name or an unknown template, removes", async () => {
		const api = new MemoryProjectsApi([], Templates);
		await expect(api.Create({ Template: "Nope", Name: "Ok", Location: "/x" })).rejects.toThrow('There is no template "Nope"');
		await expect(api.Create({ Template: "Blank", Name: "no way", Location: "/x" })).rejects.toThrow("must start with a letter");
		await api.Create({ Template: "CoinHunt", Name: "Gold", Location: "/x" });
		expect((await api.List()).map((p) => [p.Name, p.Genre])).toEqual([["Gold", "Collectathon"]]);
		await api.Remove("/nowhere");
		await api.Remove("/x/Gold/Gold.cseproject");
		expect(await api.List()).toEqual([]);
		expect([await new MemoryProjectsApi().DefaultLocation(), await new MemoryProjectsApi().PickFolder()]).toEqual(["/projects", null]);
	});
});

describe("the page", () => {
	it("starts on the desktop app's API when the preload put one there, else on projects in memory; it wears the chosen theme, and starts in it next time", async () => {
		localStorage.clear();
		document.body.innerHTML = '<div id="projects"></div>';
		const { StartProjectBrowser } = await import("../Source/Main");
		await settle();
		expect(document.querySelector('[data-ui="ProjectBrowser"]')).not.toBeNull(); // the module started itself on #projects
		const host = new MemoryProjectsApi([Project("FromApp")], Templates);
		window.cse = { projects: host };
		const element = document.createElement("div");
		document.body.appendChild(element);
		const { Manager } = StartProjectBrowser(element);
		await settle();
		expect(element.textContent).toContain("FromApp");
		expect(element.querySelector(".win-family--luna")).not.toBeNull(); // Windows XP to start with
		Manager.Get(BrowserId)!.Controller<ComboBoxController<number>>("Theme").Choose(13);
		await settle();
		expect(element.querySelector(".win-kit--tailwind")).not.toBeNull(); // Tailwind (dark) worn
		delete window.cse;
		window.cse = {}; // a preload without projects: the memory
		const other = document.createElement("div");
		document.body.appendChild(other);
		const again = StartProjectBrowser(other);
		await settle();
		expect(other.querySelector(".win-kit--tailwind")).not.toBeNull(); // the theme it was left in
		expect(again.Manager.Get(BrowserId)!.Controller<ComboBoxController<number>>("Theme").SelectedIndex).toBe(13);
		delete window.cse;
		localStorage.clear();
	});

	it("rejects the production browser page without its native projects API", async () => {
		delete window.cse;
		document.body.innerHTML = '<div id="projects"></div>';
		vi.stubEnv("DEV", false);
		try {
			vi.resetModules();
			const { StartProjectBrowser } = await import("../Source/Main");
			expect(document.querySelector('[data-ui="ProjectBrowser"]')).toBeNull();
			expect(document.querySelector('[role="alert"]')?.textContent).toContain("desktop Electron");
			expect(() => StartProjectBrowser(document.createElement("div"))).toThrow(/desktop Electron/);
			window.cse = { projects: new MemoryProjectsApi([Project("Native")], Templates) };
			const native = document.createElement("div");
			StartProjectBrowser(native);
			await settle();
			expect(native.textContent).toContain("Native");
		} finally { delete window.cse; vi.unstubAllEnvs(); document.body.innerHTML = ""; }
	});

	it("a page without the #projects element starts nothing by itself", async () => {
		document.body.innerHTML = "";
		vi.resetModules();
		await import("../Source/Main");
		await settle();
		expect(document.querySelector('[data-ui="ProjectBrowser"]')).toBeNull();
	});
});

describe("the project browser's pages", () => {
	// The app's own window is the frame: a page is a frameless window that fills it (not a window inside a window).
	it.each([["Project browser", BrowserText], ["New project", NewProjectText]])("%s is one frameless window that fills the app's window", (_name, text) => {
		const [page, ...others] = (JSON.parse(text) as { Root: { Children: { Type: string; AnchorX: string; AnchorY: string; Right: number; Bottom: number; Props: Record<string, unknown>; }[]; }; }).Root.Children;
		expect(others).toEqual([]);
		expect(page).toMatchObject({ Type: "window", AnchorX: "stretch", AnchorY: "stretch", Right: 0, Bottom: 0, Props: { Frameless: true } });
	});

	// Run, build and theme combo lists float above the window; the new-project genre list stays inside its window.
	it("the project browser's combo lists may leave the window; the genre list keeps the default", () => {
		const walk = (nodes: LayoutNode[]): Record<string, boolean> => {
			const out: Record<string, boolean> = {};
			for (const node of nodes) {
				if (node.Type === EWidgetType.ComboBox) out[node.Name] = IsEmbeddedInWindow(node);
				if (node.Children) Object.assign(out, walk(node.Children));
			}
			return out;
		};
		expect(walk(ParseLayout(BrowserText).Root.Children![0]!.Children ?? [])).toEqual({
			Theme: false, RunPlatform: false, RunMode: false, RunOs: false, BuildPlatform: false, BuildMode: false, BuildOs: false,
		});
		expect(walk(ParseLayout(NewProjectText).Root.Children![0]!.Children ?? [])).toEqual({ Genre: true });
	});

	it("the action controls sit in one bar column (theme is not bottom-pinned)", () => {
		const window = ParseLayout(BrowserText).Root.Children![0]!;
		const column = window.Children!.find((node) => node.Name === "ActionsColumn");
		expect(column?.Type).toBe(EWidgetType.Bar);
		expect(column?.AnchorY).toBe("stretch");
		expect(column?.Children?.map((node) => node.Name)).toEqual([
			"NewButton", "EditorButton", "RegisterButton", "OpenButton", "RemoveButton", "RunButton", "RunPlatform", "RunMode", "RunOs",
			"BuildButton", "BuildPlatform", "BuildMode", "BuildOs", "ThemeLabel", "Theme",
		]);
		for (const name of ["Theme", "ThemeLabel"]) {
			const node = column!.Children!.find((child) => child.Name === name)!;
			expect(node.AnchorY, name).toBeUndefined();
		}
	});
});

describe("the project browser: run and build", () => {
	type Made = Awaited<ReturnType<typeof Make>>;
	const combo = (made: Made, name: string) => made.doc(BrowserId).Controller<ComboBoxController<number>>(name);
	const modes = (made: Made) => combo(made, "RunMode");
	const greyed = (made: Made, name: string) => combo(made, name).Options.map((o) => [o.Label, o.Disabled === true]);

	it("Run is grey until a project and a mode are chosen; build modes without files are unavailable", async () => {
		const made = await Make();
		expect(made.enabled(BrowserId, "RunButton")).toBe(false);
		made.pick(BrowserId, "Projects", 0);
		await settle();
		// the browser: dev, and the builds there are; no system to pick
		expect(greyed(made, "RunPlatform")).toEqual([["Browser", false], ["Desktop", false]]);
		expect(greyed(made, "RunMode")).toEqual([["dev", false], ["build:dev", true], ["build:test", true], ["build:prod", true]]);
		expect(combo(made, "RunOs").Visible).toBe(false);
		expect(made.enabled(BrowserId, "RunButton")).toBe(true);
		modes(made).Choose(1);
		expect(modes(made).SelectedIndex).toBe(0);
		await made.press(BrowserId, "RunButton");
		expect(made.api.Ran).toEqual([{ File: "/games/Starfall/Starfall.cseproject", Mode: "dev" }]);
		expect(made.label(BrowserId, "Status")).toBe("Starfall runs (Browser - dev).");
		// the desktop: which system shows; a game's dev runs in the browser only
		combo(made, "RunPlatform").Choose(1);
		expect(combo(made, "RunOs").Visible).toBe(true);
		expect(greyed(made, "RunMode")).toEqual([["dev", true], ["build:dev", true], ["build:test", true], ["build:prod", true]]);
		expect(made.enabled(BrowserId, "RunButton")).toBe(false);
	});

	it("Build makes the picked platform's build; it makes that run mode available", async () => {
		const made = await Make();
		made.pick(BrowserId, "Projects", 0);
		await settle();
		expect(greyed(made, "BuildMode")).toEqual([["build:dev", false], ["build:test", false], ["build:prod", false]]);
		expect(combo(made, "BuildOs").Visible).toBe(false);
		// the browser's Test build: Binaries/Web/Test
		combo(made, "BuildMode").Choose(1);
		await made.press(BrowserId, "BuildButton");
		expect(made.api.Built).toEqual([{ File: "/games/Starfall/Starfall.cseproject", Platform: "Web", Configuration: "Test" }]);
		expect(made.label(BrowserId, "Status")).toBe("Built Starfall (Browser - build:test): /games/Starfall/Binaries/Web/Test");
		expect(greyed(made, "RunMode").map(([, grey]) => grey)).toEqual([false, true, false, true]);
		// Linux's Dev build: its run mode, on the desktop and Linux alone
		combo(made, "BuildPlatform").Choose(1);
		expect(combo(made, "BuildOs").Visible).toBe(true);
		combo(made, "BuildOs").Choose(1);
		combo(made, "BuildMode").Choose(0);
		await made.press(BrowserId, "BuildButton");
		expect(made.api.Built.at(-1)).toEqual({ File: "/games/Starfall/Starfall.cseproject", Platform: "Linux", Configuration: "Dev" });
		expect(made.label(BrowserId, "Status")).toBe("Built Starfall (Desktop (Linux) - build:dev): /games/Starfall/Binaries/Linux/Dev");
		combo(made, "RunPlatform").Choose(1);
		expect(greyed(made, "RunMode").map(([, grey]) => grey)).toEqual([true, true, true, true]);
		combo(made, "RunOs").Choose(1);
		expect(greyed(made, "RunMode").map(([, grey]) => grey)).toEqual([true, false, true, true]);
		modes(made).Choose(1);
		await made.press(BrowserId, "RunButton");
		expect(made.api.Ran).toEqual([{ File: "/games/Starfall/Starfall.cseproject", Mode: "linux:dev" }]);
		expect(made.label(BrowserId, "Status")).toBe("Starfall runs (Desktop (Linux) - build:dev).");
	});

	it("a run or a build that fails says why", async () => {
		const made = await Make();
		made.pick(BrowserId, "Projects", 0);
		await settle();
		vi.spyOn(made.api, "Run").mockRejectedValueOnce(new Error("the browser is gone"));
		await made.press(BrowserId, "RunButton");
		expect(made.label(BrowserId, "Status")).toBe("Starfall did not run: the browser is gone");
		vi.spyOn(made.api, "Build").mockRejectedValueOnce(new Error("disk full"));
		await made.press(BrowserId, "BuildButton");
		expect(made.label(BrowserId, "Status")).toBe("The build of Starfall failed: disk full");
		expect(made.enabled(BrowserId, "BuildButton")).toBe(true);
	});

	it("a program (the Program template) builds for the desktop only, into an .exe; its dev runs on the desktop", async () => {
		const made = await Make([{ ...Project("Hello", true, "Program"), Genre: "Application" }]);
		vi.spyOn(made.api, "Build").mockResolvedValueOnce({ Directory: "/games/Hello/Binaries/Windows/Prod", Executable: "/games/Hello/Binaries/Windows/Prod/Hello.exe" });
		made.pick(BrowserId, "Projects", 0);
		await settle();
		expect(greyed(made, "BuildPlatform")).toEqual([["Browser", true], ["Desktop", false]]);
		expect(combo(made, "BuildPlatform").SelectedIndex).toBe(1);
		expect(combo(made, "RunPlatform").SelectedIndex).toBe(1);
		expect(greyed(made, "RunMode")[0]).toEqual(["dev", false]);
		combo(made, "BuildMode").Choose(2);
		await made.press(BrowserId, "BuildButton");
		expect(made.label(BrowserId, "Status")).toBe("Built Hello (Desktop (Windows) - build:prod): /games/Hello/Binaries/Windows/Prod/Hello.exe");
	});

	it("the in-memory API refuses to run a build that isn't there", async () => {
		const api = new MemoryProjectsApi([Project("Starfall")], Templates, "/games");
		await expect(api.Run("/games/Starfall/Starfall.cseproject", "web:prod")).rejects.toThrow("There is no build for web:prod");
	});

	it("picking another project while the first one's modes are read keeps the second one's", async () => {
		const made = await Make();
		made.pick(BrowserId, "Projects", 0);
		made.pick(BrowserId, "Projects", 1);
		await settle();
		expect(modes(made).Options.every((o) => o.Disabled)).toBe(true);
	});

	it("a missing project can be neither run nor built", async () => {
		const made = await Make();
		made.pick(BrowserId, "Projects", 1);
		await settle();
		expect([made.enabled(BrowserId, "RunButton"), made.enabled(BrowserId, "BuildButton")]).toEqual([false, false]);
	});
});
