// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EDialogResult, EMessageBoxButtons, EMessageBoxResult, ParseLayout, type CSButtonController, type CSCheckBoxController, type CSComboBoxController, type CSListViewController, type CSSpinnerController, type CSTextBoxController, type CSUiDocument, type CSWindowController } from "@cse/ui";
import { type FInputManifest } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";
import editorText from "../Content/UI/EditorPreferences.ui.json?raw";
import projectText from "../Content/UI/ProjectPreferences.ui.json?raw";
import { CheckGraphics, DefaultGraphics, GraphicsPath, InputFile, CSPreferenceFile } from "./PreferencesData";
import { FocusModal } from "./ModalFocus";
import type { FPluginPreference } from "./ProjectPlugins";
import type { IInputDraft } from "./InputMapsModel";
import { IsMapPath } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { MapSettingsPath, ParseMapSettings, type FMapSettings } from "../../../../CSEngine/Core/Source/Engine/Projects/MapSettings";
import { ReadMapDocument, type FMapDocument } from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";

export interface IPreferencesHost {
	FontSize: number;
	UiScale: number;
	Keymap: string;
	Palette: { Id: string; Label: string; On: boolean; }[];
	SaveEditor(font: number, scale: number, palette: Readonly<Record<string, boolean>>, keymap: string): Promise<void>;
	LoadPlugins(content: readonly string[]): Promise<void>;
	Plugins(): FPluginPreference[];
	TogglePlugin(id: string, enabled: boolean): Promise<void>;
}

/** Code behind the two designer documents. No second rendering implementation. */
export class CSPreferences {
	public readonly Document: CSUiDocument;
	private _busy = false;
	private _ready = false;
	private _dirty = false;
	private _loading = false;
	private readonly _graphics = new CSPreferenceFile(GraphicsPath, { ...DefaultGraphics }, CheckGraphics);
	private readonly _inputs = new Map<string, CSPreferenceFile<FInputManifest>>();
	private readonly _mapSettings = new CSPreferenceFile<FMapSettings>(MapSettingsPath, { FileVersion: 1, LoadFirst: "" }, ParseMapSettings);
	private readonly _maps: CSPreferenceFile<FMapDocument>[] = [];
	private _changingMap = false;
	private _projectTab = "General";
	private readonly _events = new AbortController();
	private _categories: string[];
	private _savedFont = 14;
	private _savedScale = 100;
	private _keymapText = "{}";
	private _savedKeymap = "{}";
	private _savedPalette: Record<string, boolean> = {};
	private readonly _notice;

	public constructor(owner: CSUiDocument, private readonly _kind: "Editor" | "Project", private readonly _host: IPreferencesHost) {
		this._notice = owner.Dialogs!;
		const layout = ParseLayout(_kind === "Editor" ? editorText : projectText, owner.Widgets);
		layout.Root.Width = Math.min(_kind === "Project" ? 840 : 680, window.innerWidth - 32);
		layout.Root.Height = Math.min(_kind === "Project" ? 640 : 440, window.innerHeight - 32);
		const dialogs = owner.Dialogs!;
		void dialogs.ShowDialog(layout, { Widgets: owner.Widgets });
		this.Document = dialogs.Open.at(-1)!.Document!;
		this._categories = _kind === "Editor" ? ["Interface", "Tool Palette", "Keymap"] : ["Graphics", "Maps"];
		if (_kind === "Editor") this.HoldFrameButtonsInternal();
		this.Document.On("Categories", "selection-change", (indices) => this.SelectCategoryInternal(this.CategoriesInternal().Items[(indices as number[])[0] ?? 0]?.text ?? ""));
		this.Document.On("Filter", "change", () => this.FilterInternal());
		this.Document.On("SavePreferences", "click", () => { void this.Save(); });
		this.Document.On("ResetPreferences", "click", () => this.ResetInternal());
		this.Document.Events.On("closing", (event) => {
			if (this._busy) { event.Cancel(); return; }
			if (!this._dirty) return;
			event.Cancel();
			void dialogs.MessageBox("Save your changes before closing?", `${_kind} Preferences`, EMessageBoxButtons.YesNoCancel).then(async (result) => {
				if (result === EMessageBoxResult.Yes && !await this.Save()) return;
				if (result !== EMessageBoxResult.Cancel) { this._dirty = false; this.Document.Close(EDialogResult.Cancel); }
			});
		});
		this.Document.Events.On("closed", () => this._events.abort());
		if (_kind === "Editor") this.WireEditorInternal();
		else this.WireProjectInternal();
		this.FilterInternal();
		this.TextInternal("Filter").Focus();
		FocusModal(this.Document, "PreferencesRoot", () => { void this.Save(); });
	}

	private TextInternal(name: string): CSTextBoxController { return this.Document.Controller(name); }
	private ComboInternal(name: string): CSComboBoxController<string> { return this.Document.Controller(name); }
	private CheckInternal(name: string): CSCheckBoxController { return this.Document.Controller(name); }
	private CategoriesInternal(): CSListViewController<{ text: string; }> { return this.Document.Controller("Categories"); }
	private NoticeInternal(text: string): void { void this._notice.MessageBox(text, `${this._kind} Preferences`, EMessageBoxButtons.Ok); }
	private MarkInternal(): void { if (!this._loading) this._dirty = true; }
	private OptionsInternal(name: string, values: string[], selected = 0): void {
		const combo = this.ComboInternal(name);
		combo.Options.splice(0, combo.Options.length, ...values.map((value) => ({ Value: value, Label: value })));
		// Population is not an edit. Selection is used by the form's change handlers.
		combo.Choose(selected);
	}
	private FilterInternal(): void {
		const query = this.TextInternal("Filter").Value.trim().toLowerCase();
		const aliases: Record<string, string> = { Interface: "appearance font size ui scale", "Tool Palette": "tools ui designer code hello", Keymap: "keyboard shortcut hotkey binding spare", Graphics: "render anti aliasing fxaa shadows ambient occlusion", Input: "keyboard mouse gamepad action maps bindings touch" };
		const matches = this._categories.filter((category) => `${category} ${aliases[category]}`.toLowerCase().includes(query));
		this.CategoriesInternal().SetItems(matches.map((text) => ({ text })));
		if (matches.length) this.CategoriesInternal().Select([0]);
		else this.SelectCategoryInternal("");
	}
	private SelectCategoryInternal(category: string): void {
		if (this._kind === "Project") {
			for (const page of ["Graphics", "Maps"]) {
				this.Document.Controller<CSWindowController>(`${page}Page`).SetVisible(this._projectTab === "General" && category === page);
			}
			return;
		}
		for (const [index, page] of ["EditorPage", "PalettePage", "KeymapPage"].entries()) this.Document.Controller<CSWindowController>(page).SetVisible(category === this._categories[index]);
	}
	private WireEditorInternal(): void {
		this.Document.Controller<CSSpinnerController>("FontSize").SetValue(this._host.FontSize);
		this.Document.Controller<CSSpinnerController>("UiScale").SetValue(this._host.UiScale);
		this._keymapText = this._host.Keymap;
		this.HostInternal("KeymapPanel").SetProp("value", this._keymapText);
		this.Document.On("FontSize", "change", () => this.MarkInternal());
		this.Document.On("UiScale", "change", () => this.MarkInternal());
		this.Document.On("KeymapPanel", "change", (value) => { this._keymapText = String(value); this.HostInternal("KeymapPanel").SetProp("value", this._keymapText); this.MarkInternal(); });
		for (const item of this._host.Palette) {
			this.CheckInternal(`Palette${item.Id}`).Checked = item.On;
			this.Document.On(`Palette${item.Id}`, "change", () => this.MarkInternal());
		}
		this.RememberEditorInternal();
		this._ready = true;
	}
	private RememberEditorInternal(): void {
		this._savedFont = this.Document.Controller<CSSpinnerController>("FontSize").Value;
		this._savedScale = this.Document.Controller<CSSpinnerController>("UiScale").Value;
		this._savedKeymap = this._keymapText;
		this._savedPalette = Object.fromEntries(this._host.Palette.map((item) => [item.Id, this.CheckInternal(`Palette${item.Id}`).Checked]));
	}
	private ResetInternal(): void {
		if (this._busy || !this._ready) return;
		this._loading = true;
		if (this._kind === "Editor") {
			this.Document.Controller<CSSpinnerController>("FontSize").SetValue(this._savedFont);
			this.Document.Controller<CSSpinnerController>("UiScale").SetValue(this._savedScale);
			this._keymapText = this._savedKeymap;
			this.HostInternal("KeymapPanel").SetProp("value", this._savedKeymap);
			for (const item of this._host.Palette) this.CheckInternal(`Palette${item.Id}`).Checked = this._savedPalette[item.Id] ?? false;
		} else {
			this._graphics.Revert();
			for (const file of this._inputs.values()) file.Revert();
			for (const file of this._maps) file.Revert();
			this.ShowMapInternal();
			this.OptionsInternal("Antialias", ["FXAA", "Off"], this._graphics.Value.Antialias === "off" ? 1 : 0);
			this.CheckInternal("Shadows").Checked = this._graphics.Value.Shadows;
			this.CheckInternal("Occlusion").Checked = this._graphics.Value.SdfOcclusion;
			this.HostInternal("InputMaps").SetProp("value", JSON.stringify([...this._inputs].map(([path, file]) => ({ Path: path, Value: file.Value }))));
		}
		this._dirty = false;
		this._loading = false;
	}
	private HostInternal(name: string): { SetProp(key: string, value: string | boolean): void; } { return this.Document.Controller(name); }
	/** Save and Reset sit on the window frame, in the same place in every theme. */
	private HoldFrameButtonsInternal(): void {
		const place = (): void => {
			const root = document.querySelector("[data-name='PreferencesWindow']");
			root?.classList.add("editor-preferences-window");
			const bar = root?.querySelector(".win-window__titlebar");
			const save = root?.querySelector("[data-name='SavePreferences']");
			const reset = root?.querySelector("[data-name='ResetPreferences']");
			if (!bar || !save || !reset) return;
			const close = bar.querySelector(".win-window__button--close");
			if (reset.parentElement !== bar) bar.insertBefore(reset, close);
			if (save.parentElement !== bar) bar.insertBefore(save, close);
		};
		const observer = new MutationObserver(place);
		let frame: number | undefined;
		const watch = (): void => {
			frame = undefined;
			const root = document.querySelector("[data-name='PreferencesWindow']");
			if (!root) { frame = requestAnimationFrame(watch); return; }
			observer.observe(root, { childList: true, subtree: true });
			place();
		};
		watch();
		this.Document.Events.On("closed", () => {
			if (frame !== undefined) cancelAnimationFrame(frame);
			observer.disconnect();
		});
	}
	private WireProjectInternal(): void {
		this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(false);
		this.ShowMapInternal();
		this.Document.On("LoadFirst", "change", () => this.MarkInternal());
		this.Document.On("MapFiles", "selection-change", () => this.ShowMapInternal());
		this.Document.On("MapName", "change", (value) => {
			const file = this.SelectedMapInternal();
			if (!file || this._changingMap) return;
			file.Value = { ...file.Value, name: String(value) };
			this.MarkInternal();
		});
		for (const name of ["Antialias", "Shadows", "Occlusion"]) this.Document.On(name, "change", () => this.MarkInternal());
		this.Document.On("ProjectTabs", "change", (selected) => {
			const tab = String(selected);
			if (!["General", "Input", "Plugins"].includes(tab)) return;
			this._projectTab = tab;
			this.TextInternal("Filter").SetVisible(tab === "General"); this.CategoriesInternal().SetVisible(tab === "General");
			this.Document.Controller<CSWindowController>("InputPage").SetVisible(tab === "Input");
			this.Document.Controller<CSWindowController>("PluginsPage").SetVisible(tab === "Plugins");
			this.SelectCategoryInternal(this.CategoriesInternal().SelectedItems[0]?.text ?? "");
		});
		this.Document.On("InputMaps", "change", (value) => {
			for (const draft of JSON.parse(String(value)) as IInputDraft[]) { const file = this._inputs.get(draft.Path); if (file) file.Value = draft.Value; }
			this.HostInternal("InputMaps").SetProp("value", String(value));
			this.MarkInternal();
		});
		this.Document.On("ProjectPlugins", "toggle", (value) => { void this.TogglePluginInternal(String(value)); });
		void this.LoadProjectInternal();
	}
	private SelectedMapInternal(): CSPreferenceFile<FMapDocument> | undefined {
		const [index] = this.Document.Controller<CSListViewController<{ text: string }>>("MapFiles").SelectedIndices;
		return index === undefined ? undefined : this._maps[index];
	}
	private ShowMapInternal(): void {
		const file = this.SelectedMapInternal();
		const name = this.TextInternal("MapName");
		this._changingMap = true;
		name.SetEnabled(Boolean(file));
		name.SetValue(file?.Value.name ?? "");
		this._changingMap = false;
	}
	private async LoadMapsInternal(paths: string[]): Promise<void> {
		const maps = await Promise.all(paths.filter(IsMapPath).map(async (path) => {
			const file = new CSPreferenceFile<FMapDocument>(path, {
				version: 1, id: "", name: "", description: "", entities: [],
			}, ReadMapDocument);
			try { await file.Load(); return file; }
			catch { return undefined; }
		}));
		if (this.Document.Closed) return;
		this._maps.push(...maps.filter((map) => map !== undefined));
		const first = this.ComboInternal("LoadFirst");
		const configured = this._mapSettings.Value.LoadFirst;
		const options = [{ Value: "", Label: "Automatic" }, ...this._maps.map(({ Value, Path }) => ({ Value: Value.id, Label: Path }))];
		if (configured && !options.some((option) => option.Value === configured)) {
			options.push({ Value: configured, Label: `Missing map: ${configured}` });
		}
		first.Options.splice(0, first.Options.length, ...options);
		this._loading = true;
		first.Choose(options.findIndex((option) => option.Value === configured));
		const files = this.Document.Controller<CSListViewController<{ text: string }>>("MapFiles");
		files.SetItems(this._maps.map(({ Path }) => ({ text: Path })));
		if (this._maps.length) files.Select([0]);
		this.ShowMapInternal();
	}
	private async TogglePluginInternal(payload: string): Promise<void> {
		if (this._busy || !this._ready) return;
		const change = JSON.parse(payload) as { Id: string; Enabled: boolean; };
		this._busy = true; this.HostInternal("ProjectPlugins").SetProp("busy", true);
		this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(false);
		try { await this._host.TogglePlugin(change.Id, change.Enabled); }
		catch (error) { this.NoticeInternal((error as Error).message); }
		finally {
			this.HostInternal("ProjectPlugins").SetProp("value", JSON.stringify(this._host.Plugins()));
			this.HostInternal("ProjectPlugins").SetProp("busy", false);
			this._busy = false; this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(true);
		}
	}
	private async LoadProjectInternal(): Promise<void> {
		try {
			const response = await fetch("/cse-project.json");
			if (!response.ok) throw new Error("The project could not be opened.");
			const project = await response.json() as { Name?: string; Content?: string[]; InputPaths?: string[]; };
			if (this.Document.Closed) return;
			if (!project.Name) throw new Error("Open a project before editing its preferences.");
			if (project.Content?.includes(MapSettingsPath)) await this._mapSettings.Load();
			await this.LoadMapsInternal(project.Content ?? []);
			if (this.Document.Closed) return;
			if (project.Content?.includes(GraphicsPath)) await this._graphics.Load();
			await this._host.LoadPlugins(project.Content ?? []);
			if (this.Document.Closed) return;
			this._loading = true;
			this.OptionsInternal("Antialias", ["FXAA", "Off"], this._graphics.Value.Antialias === "off" ? 1 : 0);
			this.CheckInternal("Shadows").Checked = this._graphics.Value.Shadows;
			this.CheckInternal("Occlusion").Checked = this._graphics.Value.SdfOcclusion;
			const paths = project.InputPaths ?? project.Content?.filter((path) => path.endsWith(".input.json")) ?? [];
			const errors: string[] = [];
			await Promise.all(paths.map(async (path) => {
				try { const file = InputFile(path); await file.Load(); this._inputs.set(path, file); }
				catch { errors.push(`Could not open ${path}. Repair the input file before editing it.`); }
			}));
			if (this.Document.Closed) return;
			this.HostInternal("InputMaps").SetProp("value", JSON.stringify(paths.flatMap((path) => { const file = this._inputs.get(path); return file ? [{ Path: path, Value: file.Value }] : []; })));
			this.HostInternal("InputMaps").SetProp("errors", errors.join("\n")); this.HostInternal("InputMaps").SetProp("ready", true);
			this.HostInternal("ProjectPlugins").SetProp("value", JSON.stringify(this._host.Plugins())); this.HostInternal("ProjectPlugins").SetProp("ready", true);
			this._ready = true; this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(true);
			if (errors.length) this.NoticeInternal("Some input files could not be opened. Valid files remain editable.");
		} catch (error) { if (!this.Document.Closed) this.NoticeInternal((error as Error).message); }
		finally { this._loading = false; }
	}
	public async Save(): Promise<boolean> {
		if (this._busy || !this._ready) return false;
		this._busy = true;
		this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(false);
		try {
			if (this._kind === "Editor") {
				const palette = Object.fromEntries(this._host.Palette.map((item) => [item.Id, this.CheckInternal(`Palette${item.Id}`).Checked]));
				await this._host.SaveEditor(this.Document.Controller<CSSpinnerController>("FontSize").Value, this.Document.Controller<CSSpinnerController>("UiScale").Value, palette, this._keymapText);
				this.RememberEditorInternal();
			} else {
				// Validate every edited file before the first write. A failed write keeps the remaining drafts.
				for (const file of this._inputs.values()) if (file.Dirty) { const { CheckInput } = await import("./PreferencesData"); CheckInput(JSON.stringify(file.Value)); }
				for (const file of this._maps) if (file.Dirty) ReadMapDocument(JSON.stringify(file.Value));
				this._graphics.Value.Antialias = this.ComboInternal("Antialias").SelectedIndex === 1 ? "off" : "fxaa";
				this._graphics.Value.Shadows = this.CheckInternal("Shadows").Checked;
				this._graphics.Value.SdfOcclusion = this.CheckInternal("Occlusion").Checked;
				const loadFirst = this.ComboInternal("LoadFirst").SelectedOption?.Value ?? "";
				if (loadFirst !== this._mapSettings.Value.LoadFirst) {
					if (loadFirst && !this._maps.some((map) => map.Value.id === loadFirst)) throw new Error("Select an available startup map.");
					const previous = this._mapSettings.Value;
					this._mapSettings.Value = { ...previous, LoadFirst: loadFirst };
					try { await this._mapSettings.Save(); }
					catch (error) { this._mapSettings.Value = previous; throw error; }
				}
				if (this._graphics.Dirty) await this._graphics.Save();
				for (const file of this._inputs.values()) if (file.Dirty) await file.Save();
				for (const file of this._maps) if (file.Dirty) await file.Save();
			}
			this._dirty = false; return true;
		} catch (error) { this.NoticeInternal((error as Error).message); return false; }
		finally { this._busy = false; this.Document.Controller<CSButtonController>("SavePreferences").SetEnabled(true); }
	}
}

/** @deprecated Use IPreferencesHost. */
export type { IPreferencesHost as PreferencesHost };

/** @deprecated Use CSPreferences. */
export { CSPreferences as Preferences };
