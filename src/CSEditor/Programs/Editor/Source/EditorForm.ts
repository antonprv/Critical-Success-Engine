// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Form, SetProgramTheme, type ProgramTheme } from "@cse/program";
import {
	ToolThemeIndex, ToolThemes, type MenuController, type MenuItem, type StatusBarController, type WindowController,
} from "@cse/ui";

/** Every tool theme, in the shared order. The editor starts on Craft dark. */
export const Themes: { Label: string; Theme: ProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

export const CraftDark = Themes.findIndex((theme) => theme.Label === "Craft (dark)");

const Panels = ["GraphWindow", "SceneWindow", "InspectorWindow"] as const;

/**
 * The editor's empty shell: a menu, a status line, and three docked panels.
 * A project is not loaded here yet.
 */
export class EditorForm extends Form {
	private get Menu(): MenuController { return this.Widget<MenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[CraftDark]!.Label), CraftDark);
		SetProgramTheme(Themes[theme]!.Theme);
		this.BuildMenu(theme);
		this.On("Menu", "invoke", (item) => this.OnMenu(item as MenuItem));
		for (const name of Panels) this.On(name, "close", () => this.SyncPanel(name));
		this.Status("Ready");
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
		this.Status(chosen.Label);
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

	private Status(text: string): void {
		this.Widget<StatusBarController>("Status").SetText(0, text);
	}
}
