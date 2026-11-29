// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createApp, h, reactive } from "vue";
import { RememberedTheme, RememberTheme, CSUiManager, WinNativeFrame, WinThemeProvider, WinUiHost } from "@cse/ui";
import BrowserText from "../Content/ProjectBrowser.ui.json?raw";
import NewProjectText from "../Content/NewProject.ui.json?raw";
import { CSMemoryProjectsApi, type IProjectsApi } from "./Api";
import { BrowserId, NewProjectId, CSProjectBrowser } from "./ProjectBrowser";
import { ThemeChoices, type ThemeChoice } from "./Themes";

/** Production authoring requires native preload; the in-memory API is for internal development/tests. */
function ProjectApi(): IProjectsApi {
	if (window.cse?.projects) return window.cse.projects;
	if (import.meta.env.DEV) return new CSMemoryProjectsApi();
	throw new Error("Project Manager requires its desktop Electron host.");
}

/** Start the authoring window, or an explicitly injected test API. */
export function StartProjectBrowser(mount: HTMLElement, api: IProjectsApi = ProjectApi()): { Browser: CSProjectBrowser; Manager: CSUiManager; } {
	const documents: Record<string, string> = { [BrowserId]: BrowserText, [NewProjectId]: NewProjectText };
	const manager = new CSUiManager({
		Manifest: { FileVersion: 1, Documents: Object.keys(documents).map((id) => ({ Id: id, Path: id, Script: "" })) },
		Load: async (path) => documents[path]!,
	});
	// the theme it was left in last time, else Windows XP
	const remembered = RememberedTheme("ProjectBrowser");
	const kept = ThemeChoices.findIndex((choice) => choice.Kit === remembered?.Kit && choice.Theme === remembered.Theme && choice.Tailwind.Dark === remembered.Tailwind.Dark);
	const start = kept >= 0 ? kept : ThemeChoices.findIndex((choice) => choice.Label.startsWith("Windows XP"));
	const theme = reactive<ThemeChoice>({ ...ThemeChoices[start]! });
	createApp({
		render: () => h(WinThemeProvider, { theme: theme.Theme, kit: theme.Kit, tailwind: theme.Tailwind, class: "project-browser" }, () => h(WinNativeFrame, { title: "Project Manager" }, () => h(WinUiHost, { manager }))),
	}).mount(mount);
	const browser = new CSProjectBrowser(manager, api, (choice) => {
		Object.assign(theme, choice);
		RememberTheme("ProjectBrowser", { Kit: choice.Kit, Theme: choice.Theme, Tailwind: choice.Tailwind });
	}, start);
	void browser.Start();
	return { Browser: browser, Manager: manager };
}

const mount = document.getElementById("projects");
if (mount) {
	try { StartProjectBrowser(mount); }
	catch (error) {
		mount.setAttribute("role", "alert");
		mount.textContent = (error as Error).message;
	}
}
