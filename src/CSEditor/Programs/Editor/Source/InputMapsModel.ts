// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FActionBinding, FActionDefinition, FActionMapDefinition, FInputManifest } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";

export interface IInputDraft { Path: string; Value: FInputManifest; }
export interface IBindingRow { Kind: "Keyboard" | "Gamepad" | "Additional"; Index: number; Code: string; }

/** One editable collection: no selected map/action, and no discarded plugin fields. */
export class CSInputMapsModel {
	public Files: IInputDraft[];
	private readonly _undo: string[] = [];
	private readonly _redo: string[] = [];
	private readonly _empty = new WeakMap<FActionBinding, Set<string>>();
	public constructor(files: IInputDraft[]) {
		this.Files = files;
		for (const file of files) {
			for (let m = 0; m < file.Value.ActionMaps.length; m++) for (let a = 0; a < file.Value.ActionMaps[m]!.Actions.length; a++) {
				const action = file.Value.ActionMaps[m]!.Actions[a]!;
				action.Label ??= action.Name; action.Category ??= "";
				action.Default ??= { Keyboard: ["", ""], Gamepad: "" };
				action.Default.Keyboard ??= ["", ""]; action.Default.Gamepad ??= "";
			}
		}
	}
	public get CanUndo(): boolean { return this._undo.length > 0; }
	public get CanRedo(): boolean { return this._redo.length > 0; }
	public Change(edit: () => void): void {
		const before = JSON.stringify(this.Files);
		edit();
		if (before === JSON.stringify(this.Files)) return;
		this._undo.push(before); if (this._undo.length > 100) this._undo.shift(); this._redo.length = 0;
	}
	public Undo(): void { this.RestoreInternal(this._undo, this._redo); }
	public Redo(): void { this.RestoreInternal(this._redo, this._undo); }
	private RestoreInternal(from: string[], to: string[]): void {
		const value = from.pop(); if (value === undefined) return;
		to.push(JSON.stringify(this.Files)); this.Files = JSON.parse(value) as IInputDraft[];
	}
	public AddMap(file: IInputDraft): void {
		this.Change(() => file.Value.ActionMaps.push({ Name: Unique("NewMap", file.Value.ActionMaps), Actions: [] }));
	}
	public RenameMap(file: IInputDraft, map: FActionMapDefinition, name: string): void {
		this.Change(() => { if (file.Value.DefaultMap === map.Name) file.Value.DefaultMap = name; map.Name = name; });
	}
	public RemoveMap(file: IInputDraft, map: FActionMapDefinition): void {
		if (file.Value.ActionMaps.length <= 1) return;
		this.Change(() => {
			file.Value.ActionMaps.splice(file.Value.ActionMaps.indexOf(map), 1);
			if (file.Value.DefaultMap === map.Name) file.Value.DefaultMap = file.Value.ActionMaps[0]!.Name;
		});
	}
	public AddAction(map: FActionMapDefinition): void {
		this.Change(() => { const name = Unique("NewAction", map.Actions); map.Actions.push({ Name: name, Label: name, Category: "", Default: { Keyboard: ["", ""], Gamepad: "" } }); });
	}
	public RemoveAction(map: FActionMapDefinition, action: FActionDefinition): void { this.Change(() => map.Actions.splice(map.Actions.indexOf(action), 1)); }
	public Rows(binding: FActionBinding): IBindingRow[] {
		return [
			...binding.Keyboard.flatMap((code, index) => code || this._empty.get(binding)?.has(`Keyboard${index}`) ? [{ Kind: "Keyboard" as const, Index: index, Code: code }] : []),
			...binding.Gamepad || this._empty.get(binding)?.has("Gamepad0") ? [{ Kind: "Gamepad" as const, Index: 0, Code: binding.Gamepad }] : [],
			...(binding.Additional ?? []).map((code, index) => ({ Kind: "Additional" as const, Index: index, Code: code })),
		];
	}
	public AddBinding(action: FActionDefinition): IBindingRow {
		let index = 0;
		this.Change(() => { const more = action.Default.Additional ??= []; index = more.length; more.push(""); });
		return { Kind: "Additional", Index: index, Code: "" };
	}
	public SetBinding(action: FActionDefinition, row: IBindingRow, code: string): void {
		if (!code) { let keep = this._empty.get(action.Default); if (!keep) { keep = new Set(); this._empty.set(action.Default, keep); } keep.add(`${row.Kind}${row.Index}`); }
		this.Change(() => {
			if (row.Kind === "Keyboard") action.Default.Keyboard[row.Index] = code;
			else if (row.Kind === "Gamepad") action.Default.Gamepad = code;
			else action.Default.Additional![row.Index] = code;
		});
	}
	public RemoveBinding(action: FActionDefinition, row: IBindingRow): void {
		if (row.Kind !== "Additional") { this.SetBinding(action, row, ""); this._empty.get(action.Default)?.delete(`${row.Kind}${row.Index}`); return; }
		this.Change(() => { action.Default.Additional!.splice(row.Index, 1); if (!action.Default.Additional!.length) delete action.Default.Additional; });
	}
}

function Unique(stem: string, entries: readonly { Name: string; }[]): string {
	let name = stem;
	for (let i = 2; entries.some((entry) => entry.Name === name); i++) name = `${stem}${i}`;
	return name;
}

/** @deprecated Use IInputDraft. */
export type { IInputDraft as InputDraft };

/** @deprecated Use IBindingRow. */
export type { IBindingRow as BindingRow };

/** @deprecated Use CSInputMapsModel. */
export { CSInputMapsModel as InputMapsModel };
