// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DialogResult, MessageBoxButtons, MessageBoxResult, ParseLayout, type ButtonController, type CheckBoxController, type ComboBoxController, type LabelController, type ListViewController, type SpinnerController, type TextBoxController, type UiDocument, type WindowController } from "@cse/ui";
import { PadAxes, PadButtons, type ActionDefinition, type InputManifest } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";
import editorText from "../Content/UI/EditorPreferences.ui.json?raw";
import projectText from "../Content/UI/ProjectPreferences.ui.json?raw";
import { CheckGraphics, DefaultGraphics, GraphicsPath, InputFile, PreferenceFile } from "./PreferencesData";
import { FocusModal } from "./ModalFocus";

export interface PreferencesHost {
	FontSize: number;
	Palette: { Id: string; Label: string; On: boolean; }[];
	SaveEditor(font: number, palette: Readonly<Record<string, boolean>>): Promise<void>;
}

/** Code behind the two designer documents. No second rendering implementation. */
export class Preferences {
	public readonly Document: UiDocument;
	private _busy = false;
	private _ready = false;
	private _dirty = false;
	private _loading = false;
	private _input: PreferenceFile<InputManifest> | undefined;
	private _graphics = new PreferenceFile(GraphicsPath, { ...DefaultGraphics }, CheckGraphics);
	private _inputPaths: string[] = [];
	private readonly _inputs = new Map<string, PreferenceFile<InputManifest>>();
	private _map = 0;
	private _action = 0;
	private _recording = false;
	private _inputRequest = 0;
	private readonly _events = new AbortController();
	private _categories: string[];

	public constructor(owner: UiDocument, private readonly _kind: "Editor" | "Project", private readonly _host: PreferencesHost) {
		const layout = ParseLayout(_kind === "Editor" ? editorText : projectText);
		layout.Root.Width = Math.min(936, window.innerWidth - 32);
		layout.Root.Height = Math.min(760, window.innerHeight - 32);
		const dialogs = owner.Dialogs!;
		void dialogs.ShowDialog(layout, { Widgets: owner.Widgets });
		this.Document = dialogs.Open.at(-1)!.Document!;
		this._categories = _kind === "Editor" ? ["Interface", "Tool Palette"] : ["Graphics", "Input"];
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
		const pages = this._kind === "Editor" ? ["EditorPage", "PalettePage"] : ["GraphicsPage", "InputPage"];
		for (let i = 0; i < pages.length; i++) this.Document.Controller<WindowController>(pages[i]!).SetVisible(category === this._categories[i]);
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
	private WireProject(): void {
		this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(false);
		for (const name of ["Antialias", "Shadows", "Occlusion"]) this.Document.On(name, "change", () => this.Mark());
		this.Document.On("Manifest", "change", () => { if (!this._loading) void this.LoadInput(); });
		this.Document.On("Map", "change", () => { if (!this._loading) { this._map = this.Combo("Map").SelectedIndex; this._action = 0; this.DrawActions(); } });
		this.Document.On("Action", "change", () => { if (!this._loading) { this._action = this.Combo("Action").SelectedIndex; this.DrawAction(); } });
		for (const name of ["ActionName", "ActionLabel", "Category", "Primary", "Secondary", "Gamepad", "Touch"]) this.Document.On(name, "change", () => this.EditAction());
		this.Document.On("InputName", "change", () => { if (!this._loading && this._input) { this._input.Value.Name = this.Text("InputName").Value; this.Mark(); } });
		this.Document.On("MapName", "change", () => {
			if (this._loading || !this._input) return;
			const map = this._input.Value.ActionMaps[this._map]!;
			const name = this.Text("MapName").Value;
			if (this._input.Value.DefaultMap === map.Name) this._input.Value.DefaultMap = name;
			map.Name = name;
			const option = this.Combo("Map").Options[this._map]!;
			option.Value = name; option.Label = name; this.Mark();
		});
		this.Document.On("AddMap", "click", () => {
			if (!this._input) return;
			const maps = this._input.Value.ActionMaps;
			let name = "NewMap";
			for (let i = 2; maps.some((map) => map.Name === name); i++) name = `NewMap${i}`;
			maps.push({ Name: name, Actions: [] }); this._map = maps.length - 1; this._action = 0; this.Mark(); this.DrawMaps();
		});
		this.Document.On("RemoveMap", "click", () => {
			if (!this._input || this._input.Value.ActionMaps.length <= 1) return;
			const manifest = this._input.Value;
			const removed = manifest.ActionMaps.splice(this._map, 1)[0]!;
			if (manifest.DefaultMap === removed.Name) manifest.DefaultMap = manifest.ActionMaps[0]!.Name;
			this._map = 0; this._action = 0; this.Mark(); this.DrawMaps();
		});
		this.Document.On("DefaultMap", "click", () => {
			if (!this._input) return;
			this._input.Value.DefaultMap = this._input.Value.ActionMaps[this._map]!.Name;
			this.Mark(); this.DrawMaps();
		});
		this.Document.On("AddAction", "click", () => {
			const actions = this._input?.Value.ActionMaps[this._map]?.Actions;
			if (!actions) return;
			let name = "NewAction";
			for (let i = 2; actions.some((action) => action.Name === name); i++) name = `NewAction${i}`;
			actions.push({ Name: name, Label: name, Category: "", Default: { Keyboard: ["", ""], Gamepad: "" } });
			this._action = actions.length - 1; this.Mark(); this.DrawActions();
		});
		this.Document.On("RemoveAction", "click", () => {
			this._input?.Value.ActionMaps[this._map]?.Actions.splice(this._action, 1);
			this._action = 0; this.Mark(); this.DrawActions();
		});
		this.Document.On("RecordPrimary", "click", () => { this._recording = true; this.Say("Press a key or mouse button. Escape cancels."); });
		window.addEventListener("keydown", (event) => {
			if (!this._recording) return;
			event.preventDefault(); event.stopImmediatePropagation(); this._recording = false;
			if (event.code === "Escape") { this.Say("Recording cancelled."); return; }
			this.Text("Primary").SetValue(event.code);
		}, { capture: true, signal: this._events.signal });
		window.addEventListener("pointerdown", (event) => {
			if (!this._recording) return;
			event.preventDefault(); event.stopImmediatePropagation(); this._recording = false;
			this.Text("Primary").SetValue(`Mouse${event.button}`);
		}, { capture: true, signal: this._events.signal });
		void this.LoadProject();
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
			if (this.Document.Closed) return;
			this._loading = true;
			this.Options("Antialias", ["FXAA", "Off"], this._graphics.Value.Antialias === "off" ? 1 : 0);
			this.Check("Shadows").Checked = this._graphics.Value.Shadows;
			this.Check("Occlusion").Checked = this._graphics.Value.SdfOcclusion;
			this._inputPaths = project.InputPaths ?? project.Content?.filter((path) => path.endsWith(".input.json")) ?? [];
			this.Options("Manifest", this._inputPaths);
			this._loading = false;
			await this.LoadInput();
			if (this.Document.Closed) return;
			this._ready = true;
			this.Document.Controller<ButtonController>("SavePreferences").SetEnabled(true);
			this.Say("Changes apply when saved.");
		} catch (error) { if (!this.Document.Closed) this.Say((error as Error).message); }
		finally { this._loading = false; }
	}
	private async LoadInput(): Promise<void> {
		const request = ++this._inputRequest;
		const path = this._inputPaths[this.Combo("Manifest").SelectedIndex];
		if (!path) { this.DrawMaps(); return; }
		try {
			let file = this._inputs.get(path);
			if (!file) { file = InputFile(path); await file.Load(); this._inputs.set(path, file); }
			if (this.Document.Closed || request !== this._inputRequest) return;
			this._input = file; this._map = 0; this._action = 0; this.DrawMaps();
		} catch (error) { if (this.Document.Closed || request !== this._inputRequest) return; this._input = undefined; this.DrawMaps(); this.Say((error as Error).message); }
	}
	private DrawMaps(): void {
		this._loading = true;
		const maps = this._input?.Value.ActionMaps ?? [];
		this.Options("Map", maps.map((map) => map.Name), this._map);
		this.Text("InputName").SetValue(this._input?.Value.Name ?? "");
		this.Text("InputName").SetEnabled(maps.length > 0);
		this.Document.Controller<ButtonController>("DefaultMap").Label = maps[this._map]?.Name === this._input?.Value.DefaultMap ? "Default map" : "Set default";
		this.Document.Controller<ButtonController>("RemoveMap").SetEnabled(maps.length > 1);
		for (const name of ["AddMap", "AddAction", "DefaultMap"]) this.Document.Controller<ButtonController>(name).SetEnabled(maps.length > 0);
		this._loading = false; this.DrawActions();
	}
	private DrawActions(): void {
		this._loading = true;
		this.Text("MapName").SetValue(this._input?.Value.ActionMaps[this._map]?.Name ?? "");
		this.Text("MapName").SetEnabled(!!this._input);
		this.Options("Action", this._input?.Value.ActionMaps[this._map]?.Actions.map((action) => action.Name) ?? [], this._action);
		this._loading = false; this.DrawAction();
	}
	private CurrentAction(): ActionDefinition | undefined { return this._input?.Value.ActionMaps[this._map]?.Actions[this._action]; }
	private DrawAction(): void {
		this._loading = true;
		const action = this.CurrentAction();
		for (const [key, value] of Object.entries({ ActionName: action?.Name ?? "", ActionLabel: action?.Label ?? "", Category: action?.Category ?? "", Primary: action?.Default.Keyboard[0] ?? "", Secondary: action?.Default.Keyboard[1] ?? "" })) { this.Text(key).SetValue(value); this.Text(key).SetEnabled(!!action); }
		const pads = [...new Set(["", ...PadButtons, ...PadAxes, action?.Default.Gamepad ?? ""])];
		this.Options("Gamepad", pads, pads.indexOf(action?.Default.Gamepad ?? ""));
		this.Options("Touch", ["Automatic", "MoveStick", "LookStick", "Button", "None"], [undefined, "MoveStick", "LookStick", "Button", "None"].indexOf(action?.Touch));
		for (const key of ["Gamepad", "Touch"]) this.Combo(key).SetEnabled(!!action);
		for (const key of ["RemoveAction", "RecordPrimary"]) this.Document.Controller<ButtonController>(key).SetEnabled(!!action);
		this._loading = false;
	}
	private EditAction(): void {
		if (this._loading) return;
		const action = this.CurrentAction();
		if (!action) return;
		action.Name = this.Text("ActionName").Value;
		action.Label = this.Text("ActionLabel").Value;
		action.Category = this.Text("Category").Value;
		action.Default.Keyboard = [this.Text("Primary").Value, this.Text("Secondary").Value];
		action.Default.Gamepad = this.Combo("Gamepad").SelectedOption?.Value ?? "";
		const touch = this.Combo("Touch").SelectedOption?.Value;
		if (touch === "Automatic") delete action.Touch;
		else action.Touch = touch as ActionDefinition["Touch"] & string;
		const option = this.Combo("Action").Options[this._action];
		if (option) { option.Value = action.Name; option.Label = action.Name; }
		this.Mark();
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
