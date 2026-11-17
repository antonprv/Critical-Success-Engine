// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DialogResult, MessageBoxButtons, MessageBoxResult, ParseLayout, type ButtonController, type CheckBoxController, type ComboBoxController, type LabelController, type ListViewController, type SpinnerController, type TextBoxController, type UiDocument, type WindowController } from "@cse/ui";
import { type InputManifest } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";
import editorText from "../Content/UI/EditorPreferences.ui.json?raw";
import projectText from "../Content/UI/ProjectPreferences.ui.json?raw";
import { CheckGraphics, DefaultGraphics, GraphicsPath, InputFile, PreferenceFile } from "./PreferencesData";
import { FocusModal } from "./ModalFocus";
import type { PluginPreference } from "./ProjectPlugins";
import type { InputDraft } from "./InputMapsModel";

export interface PreferencesHost {
	FontSize: number;
	Palette: { Id: string; Label: string; On: boolean; }[];
	SaveEditor(font: number, palette: Readonly<Record<string, boolean>>): Promise<void>;
	LoadPlugins(content: readonly string[]): Promise<void>;
	Plugins(): PluginPreference[];
	TogglePlugin(id: string, enabled: boolean): Promise<void>;
}

/** Code behind the two designer documents. No second rendering implementation. */
export class Preferences {
	public readonly Document: UiDocument;
	private _busy = false;
	private _ready = false;
	private _dirty = false;
	private _loading = false;
	private readonly _graphics = new PreferenceFile(GraphicsPath, { ...DefaultGraphics }, CheckGraphics);
	private readonly _inputs = new Map<string, PreferenceFile<InputManifest>>();
	private _projectTab = "General";
	private readonly _events = new AbortController();
	private _categories: string[];

	public constructor(owner: UiDocument, private readonly _kind: "Editor" | "Project", private readonly _host: PreferencesHost) {
		const layout = ParseLayout(_kind === "Editor" ? editorText : projectText, owner.Widgets);
		layout.Root.Width = Math.min(_kind === "Project" ? 1120 : 936, window.innerWidth - 32);
		layout.Root.Height = Math.min(_kind === "Project" ? 800 : 760, window.innerHeight - 32);
		const dialogs = owner.Dialogs!;
		void dialogs.ShowDialog(layout, { Widgets: owner.Widgets });
		this.Document = dialogs.Open.at(-1)!.Document!;
		this._categories = _kind === "Editor" ? ["Interface", "Tool Palette"] : ["Graphics"];
		this.Document.On("Categories", "selection-change", (indices) => this.SelectCategory(this.Categories().Items[(indices as number[])[0] ?? 0]?.text ?? ""));
		this.Document.On("Filter", "change", () => this.Filter());
		this.Document.On("SavePreferences", "click", () => { void this.Save(); });
		this.Document.On("ClosePreferences", "click", () => this.Document.Close());
		this.Document.Events.On("closing", (event) => {
			if (this._busy) { event.Cancel(); return; }
			if (!this._dirty) return;
			event.Cancel();
			void dialogs.MessageBox("Save your changes before closing?", `${_kind} Preferences`, MessageBoxButtons.YesNoCancel).then(async (result) => {
				if (result === MessageBoxResult.Yes && !await this.Save()) return;
				if (result !== MessageBoxResult.Cancel) { this._dirty = false; this.Document.Close(DialogResult.Cancel); }
			});
		});
		this.Document.Events.On("closed", () => this._events.abort());
		if (_kind === "Editor") this.WireEditor();
		else this.WireProject();
		this.Filter();
		this.Text("Filter").Focus();
		FocusModal(this.Document, "PreferencesRoot", () => { void this.Save(); });
	}

	private Text(name: string): TextBoxController { return this.Document.Controller(name); }
	private Combo(name: string): ComboBoxController<string> { return this.Document.Controller(name); }
	private Check(name: string): CheckBoxController { return this.Document.Controller(name); }
	private Categories(): ListViewController<{ text: string; }> { return this.Document.Controller("Categories"); }
	private Say(text: string): void { this.Document.Controller<LabelController>("Feedback").Label = text; }
	private Mark(): void { if (!this._loading) { this._dirty = true; this.Say("Unsaved changes"); } }
	private Options(name: string, values: string[], selected = 0): void {
		const combo = this.Combo(name);
		combo.Options.splice(0, combo.Options.length, ...values.map((value) => ({ Value: value, Label: value || "None" })));
		// Population is not an edit. Selection is used by the form's change handlers.
		combo.Choose(selected);
	}
	private Filter(): void {
		const query = this.Text("Filter").Value.trim().toLowerCase();
		const aliases: Record<string, string> = { Interface: "appearance font size", "Tool Palette": "tools ui designer code hello", Graphics: "render anti aliasing fxaa shadows ambient occlusion", Input: "keyboard mouse gamepad action maps bindings touch" };
		const matches = this._categories.filter((category) => `${category} ${aliases[category]}`.toLowerCase().includes(query));
		this.Categories().SetItems(matches.map((text) => ({ text })));
		if (matches.length) this.Categories().Select([0]);
		else { this.SelectCategory(""); this.Say("No settings match your search."); }
	}
	private SelectCategory(category: string): void {
		if (this._kind === "Project") { this.Document.Controller<WindowController>("GraphicsPage").SetVisible(this._projectTab === "General" && category === "Graphics"); return; }
		for (const [index, page] of ["EditorPage", "PalettePage"].entries()) this.Document.Controller<WindowController>(page).SetVisible(category === this._categories[index]);
	}
	private WireEditor(): void {
		this.Document.Controller<SpinnerController>("FontSize").SetValue(this._host.FontSize);
		this.Document.On("FontSize", "change", () => this.Mark());
		for (const item of this._host.Palette) {
			this.Check(`Palette${item.Id}`).Checked = item.On;
			this.Document.On(`Palette${item.Id}`, "change", () => this.Mark());
		}
		this._ready = true;
	}
	private Host(name: string): { SetProp(key: string, value: string | boolean): void; } { return this.Document.Controller(name); }
	private WireProject(): void {
		this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(false);
		for (const name of ["Antialias", "Shadows", "Occlusion"]) this.Document.On(name, "change", () => this.Mark());
		this.Document.On("ProjectTabs", "change", (selected) => {
			const tab = String(selected);
			if (!["General", "Input", "Plugins"].includes(tab)) return;
			this._projectTab = tab;
			this.Text("Filter").SetVisible(tab === "General"); this.Categories().SetVisible(tab === "General");
			this.Document.Controller<WindowController>("InputPage").SetVisible(tab === "Input");
			this.Document.Controller<WindowController>("PluginsPage").SetVisible(tab === "Plugins");
			this.SelectCategory(this.Categories().SelectedItems[0]?.text ?? "");
		});
		this.Document.On("InputMaps", "change", (value) => {
			for (const draft of JSON.parse(String(value)) as InputDraft[]) { const file = this._inputs.get(draft.Path); if (file) file.Value = draft.Value; }
			this.Host("InputMaps").SetProp("value", String(value));
			this.Mark();
		});
		this.Document.On("InputMaps", "message", (text) => this.Say(String(text)));
		this.Document.On("ProjectPlugins", "toggle", (value) => { void this.TogglePlugin(String(value)); });
		void this.LoadProject();
	}
	private async TogglePlugin(payload: string): Promise<void> {
		if (this._busy || !this._ready) return;
		const change = JSON.parse(payload) as { Id: string; Enabled: boolean; };
		this._busy = true; this.Host("ProjectPlugins").SetProp("busy", true);
		this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(false);
		this.Say("Applying plugin change…");
		try {
			await this._host.TogglePlugin(change.Id, change.Enabled);
			this.Say(`${change.Id} ${change.Enabled ? "enabled" : "disabled"}. The project stays open.`);
		} catch (error) { this.Say((error as Error).message); }
		finally {
			this.Host("ProjectPlugins").SetProp("value", JSON.stringify(this._host.Plugins()));
			this.Host("ProjectPlugins").SetProp("busy", false);
			this._busy = false; this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(true);
		}
	}
	private async LoadProject(): Promise<void> {
		this.Say("Loading project preferences…");
		try {
			const response = await fetch("/cse-project.json");
			if (!response.ok) throw new Error("The project could not be opened.");
			const project = await response.json() as { Name?: string; Content?: string[]; InputPaths?: string[]; };
			if (this.Document.Closed) return;
			if (!project.Name) throw new Error("Open a project before editing its preferences.");
			if (project.Content?.includes(GraphicsPath)) await this._graphics.Load();
			await this._host.LoadPlugins(project.Content ?? []);
			if (this.Document.Closed) return;
			this._loading = true;
			this.Options("Antialias", ["FXAA", "Off"], this._graphics.Value.Antialias === "off" ? 1 : 0);
			this.Check("Shadows").Checked = this._graphics.Value.Shadows;
			this.Check("Occlusion").Checked = this._graphics.Value.SdfOcclusion;
			const paths = project.InputPaths ?? project.Content?.filter((path) => path.endsWith(".input.json")) ?? [];
			const errors: string[] = [];
			await Promise.all(paths.map(async (path) => {
				try { const file = InputFile(path); await file.Load(); this._inputs.set(path, file); }
				catch { errors.push(`Could not open ${path}. Repair the input file before editing it.`); }
			}));
			if (this.Document.Closed) return;
			this.Host("InputMaps").SetProp("value", JSON.stringify(paths.flatMap((path) => { const file = this._inputs.get(path); return file ? [{ Path: path, Value: file.Value }] : []; })));
			this.Host("InputMaps").SetProp("errors", errors.join("\n")); this.Host("InputMaps").SetProp("ready", true);
			this.Host("ProjectPlugins").SetProp("value", JSON.stringify(this._host.Plugins())); this.Host("ProjectPlugins").SetProp("ready", true);
			this._ready = true; this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(true);
			this.Say(errors.length ? "Some input files could not be opened. Valid files remain editable." : "Changes apply when saved. Plugin switches apply immediately.");
		} catch (error) { if (!this.Document.Closed) this.Say((error as Error).message); }
		finally { this._loading = false; }
	}
	public async Save(): Promise<boolean> {
		if (this._busy || !this._ready) return false;
		this._busy = true;
		this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(false);
		this.Say("Saving preferences…");
		try {
			if (this._kind === "Editor") {
				await this._host.SaveEditor(this.Document.Controller<SpinnerController>("FontSize").Value, Object.fromEntries(this._host.Palette.map((item) => [item.Id, this.Check(`Palette${item.Id}`).Checked])));
			} else {
				// Validate every edited file before the first write. A failed write keeps the remaining drafts.
				for (const file of this._inputs.values()) if (file.Dirty) { const { CheckInput } = await import("./PreferencesData"); CheckInput(JSON.stringify(file.Value)); }
				this._graphics.Value.Antialias = this.Combo("Antialias").SelectedIndex === 1 ? "off" : "fxaa";
				this._graphics.Value.Shadows = this.Check("Shadows").Checked;
				this._graphics.Value.SdfOcclusion = this.Check("Occlusion").Checked;
				if (this._graphics.Dirty) await this._graphics.Save();
				for (const file of this._inputs.values()) if (file.Dirty) await file.Save();
			}
			this._dirty = false; this.Say("Preferences saved."); return true;
		} catch (error) { this.Say((error as Error).message); return false; }
		finally { this._busy = false; this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(true); }
	}
}
