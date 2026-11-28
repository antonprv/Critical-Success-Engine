// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FMenuItem } from "@cse/ui";

const DefaultShortcuts = {
	save: "Ctrl+S", undo: "Ctrl+Z", redo: "Ctrl+Y", duplicate: "Ctrl+D",
	copy: "Ctrl+C", cut: "Ctrl+X", paste: "Ctrl+V", delete: "Delete",
};

interface FEditorMenuState {
	SaveDisabled: boolean;
	LightingAvailable: boolean;
	ModulesAvailable?: boolean;
	BakeDisabled?: boolean;
	BakeRunning?: boolean;
	ContinuousLighting?: boolean;
	DesignerDisabled: boolean;
	HasSelection: boolean;
	CanUndo: boolean;
	CanRedo: boolean;
	CanPaste: boolean;
	Layout: string;
	Layouts: readonly { Name: string }[];
	Panels: readonly { Id: string; Label: string; Visible: boolean }[];
	Plugins: readonly { Id: string; Label: string; Enabled: boolean }[];
	Themes: readonly { Label: string }[];
	Theme: number;
}

export function BuildEditorMenu(
	state: FEditorMenuState, chord: (id: keyof typeof DefaultShortcuts) => string = (id) => DefaultShortcuts[id],
): FMenuItem[] {
	return [
		{ Id: "file", Label: "&File", Items: [
			{ Id: "open", Label: "&Open project...", Shortcut: "Ctrl+O", Disabled: true },
			{ Id: "save-code", Label: "&Save", Shortcut: chord("save"), Disabled: state.SaveDisabled },
			...(state.LightingAvailable ? [
				{ Id: "bake-lighting", Label: "Bake &lighting", Disabled: state.BakeDisabled ?? true },
				{ Id: "continuous-lighting", Label: "Continuous lighting bake", Checkable: true, Checked: state.ContinuousLighting ?? false },
				{ Id: "cancel-lighting", Label: "Cancel lighting bake", Disabled: !state.BakeRunning },
			] : []),
			{ Id: "scene-text", Label: "Scene as &text" },
			{ Id: "design-window", Label: "Designer &window", Disabled: state.DesignerDisabled },
		] },
		{ Id: "edit", Label: "&Edit", Items: [
			{ Id: "undo", Label: "&Undo", Shortcut: chord("undo"), Disabled: !state.CanUndo },
			{ Id: "redo", Label: "&Redo", Shortcut: chord("redo"), Disabled: !state.CanRedo },
			{ Id: "add-entity", Label: "&Add entity" },
			{ Id: "duplicate-entity", Label: "D&uplicate entity", Shortcut: chord("duplicate"), Disabled: !state.HasSelection },
			{ Id: "copy-entity", Label: "&Copy entity", Shortcut: chord("copy"), Disabled: !state.HasSelection },
			{ Id: "cut-entity", Label: "Cu&t entity", Shortcut: chord("cut"), Disabled: !state.HasSelection },
			{ Id: "paste-entity", Label: "&Paste entity", Shortcut: chord("paste"), Disabled: !state.CanPaste },
			{ Id: "delete-entity", Label: "&Delete entity", Shortcut: chord("delete"), Disabled: !state.HasSelection },
			{ Id: "preferences-sep", Label: "", Separator: true },
			{ Id: "editor-preferences", Label: "Editor &Preferences..." },
			{ Id: "project-preferences", Label: "Project Preferences..." },
		] },
		{ Id: "view", Label: "&View", Items: [
			{ Id: "layout-default", Label: "Default layout", Checkable: true, Checked: state.Layout === "Default" },
			...state.Layouts.map((preset) => ({
				Id: `layout-${preset.Name}`, Label: preset.Name, Checkable: true, Checked: preset.Name === state.Layout,
			})),
			{ Id: "layout-save", Label: "Save layout" },
			{ Id: "layout-sep", Label: "", Separator: true },
			{ Id: "scene-map", Label: "Scene map", Checkable: true, Checked: false },
			...state.Panels.map(({ Id: name, Label, Visible }) => ({
				Id: `panel-${name}`, Label: Label, Checkable: true,
				Checked: Visible,
			})),
		] },
		{ Id: "tools", Label: "&Tools", Items: [
			{ Id: "project-modules", Label: "Project &modules...", Disabled: !state.ModulesAvailable },
			{ Id: "select-modules", Label: "&Select modules...", Disabled: !state.ModulesAvailable },
			{ Id: "tool-design", Label: "&UI Designer..." },
			{ Id: "tool-code", Label: "&Code..." },
			...state.Plugins.map((plugin) => ({ Id: `tool-plugin-${plugin.Id}`, Label: `${plugin.Label}...`, Disabled: !plugin.Enabled })),
		] },
		{ Id: "theme", Label: "&Theme", Items: state.Themes.map((entry, index) => ({
			Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === state.Theme,
		})) },
	];
}
