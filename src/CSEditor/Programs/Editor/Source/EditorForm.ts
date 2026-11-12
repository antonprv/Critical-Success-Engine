// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Form, ProgramLook, SetProgramTheme, type ProgramTheme } from "@cse/program";
import {
	ToolThemeIndex, ToolThemes,
	type ButtonController, type LabelController, type MenuController, type MenuItem, type StatusBarController, type WindowController,
} from "@cse/ui";

/** Every tool theme, in the shared order. The editor starts on Craft dark. */
export const Themes: { Label: string; Theme: ProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

export const CraftDark = Themes.findIndex((theme) => theme.Label === "Craft (dark)");

/** Pages of the center pane. Code is the only one with Monaco. UI Designer has none. */
export const WorkTabs = [
	{ Id: "scene", Label: "Scene", Button: "BtnScene", Page: "PageScene" },
	{ Id: "game", Label: "Game", Button: "BtnGame", Page: "PageGame" },
	{ Id: "content", Label: "Content", Button: "BtnContent", Page: "PageContent" },
	{ Id: "source", Label: "Source", Button: "BtnSource", Page: "PageSource" },
	{ Id: "code", Label: "Code", Button: "BtnCode", Page: "" },
	{ Id: "design", Label: "UI Designer", Button: "BtnDesign", Page: "PageDesign" },
] as const;

const Panels = ["GraphWindow", "WorkWindow", "InspectorWindow", "ConsoleWindow"] as const;

interface CodeSurface {
	SetProp(key: string, value: boolean): void;
	Properties: Record<string, unknown>;
}

/**
 * The editor shell: docked graph, inspector and console, and the center pages
 * Scene, Game, Content, Source, Code and UI Designer.
 */
export class EditorForm extends Form {
	private get Menu(): MenuController { return this.Widget<MenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[CraftDark]!.Label), CraftDark);
		SetProgramTheme(Themes[theme]!.Theme);
		this.BuildMenu(theme);
		this.On("Menu", "invoke", (item) => this.OnMenu(item as MenuItem));
		for (const name of Panels) this.On(name, "close", () => this.SyncPanel(name));
		for (const tab of WorkTabs) this.On(tab.Button, "click", () => this.ShowTab(tab.Id));
		this.ShowTab("scene");
	}

	private BuildMenu(theme: number): void {
		this.Menu.Items.splice(0, this.Menu.Items.length,
			{ Id: "file", Label: "&File", Items: [
				{ Id: "open", Label: "&Open project...", Shortcut: "Ctrl+O", Disabled: true },
			] },
			{ Id: "edit", Label: "&Edit", Items: [
				{ Id: "undo", Label: "&Undo", Shortcut: "Ctrl+Z", Disabled: true },
				{ Id: "redo", Label: "&Redo", Shortcut: "Ctrl+Y", Disabled: true },
			] },
			{ Id: "view", Label: "&View", Items: Panels.map((name) => ({
				Id: `panel-${name}`, Label: this.Widget<WindowController>(name).Title, Checkable: true, Checked: true,
			})) },
			{ Id: "theme", Label: "&Theme", Items: Themes.map((entry, index) => ({
				Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === theme,
			})) },
		);
	}

	private OnMenu(item: MenuItem): void {
		if (item.Id.startsWith("theme-")) this.ChooseTheme(Number(item.Id.slice("theme-".length)));
		else if (item.Id.startsWith("panel-")) this.TogglePanel(item.Id.slice("panel-".length));
	}

	private ChooseTheme(index: number): void {
		const chosen = Themes[index];
		if (!chosen) return;
		SetProgramTheme(chosen.Theme);
		this.Settings.Set("Editor.Theme", chosen.Label);
		for (const item of this.Menu.Find("theme")!.Items!) item.Checked = item.Id === `theme-${index}`;
		this.Code().SetProp("dark", ProgramLook().Tailwind?.Dark === true);
		this.Status(chosen.Label);
	}

	/** Shows one center page. Code mounts Monaco; UI Designer does not. */
	public ShowTab(id: string): void {
		const selected = WorkTabs.find((tab) => tab.Id === id);
		if (!selected) return;
		for (const tab of WorkTabs) {
			if (tab.Page) this.Widget<LabelController>(tab.Page).SetVisible(tab.Id === id);
			this.Widget<ButtonController>(tab.Button).IsDefault = tab.Id === id;
		}
		this.Code().SetProp("active", id === "code");
		this.Code().SetProp("dark", ProgramLook().Tailwind?.Dark === true);
		this.Widget<WindowController>("WorkWindow").Title = selected.Label;
		this.Status(selected.Label);
	}

	private TogglePanel(name: string): void {
		const window = this.Widget<WindowController>(name);
		if (window.Visible) window.RequestClose();
		else window.SetVisible(true);
		this.SyncPanel(name);
	}

	private SyncPanel(name: string): void {
		const window = this.Widget<WindowController>(name);
		const item = this.Menu.Find(`panel-${name}`)!;
		item.Checked = window.Visible;
		this.Status(window.Visible ? `${window.Title} shown` : `${window.Title} hidden`);
	}

	private Code(): CodeSurface { return this.Widget<CodeSurface>("CodeSurface"); }

	private Status(text: string): void {
		this.Widget<StatusBarController>("Status").SetText(0, text);
	}
}
