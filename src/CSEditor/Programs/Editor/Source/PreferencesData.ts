// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ParseInputManifest, MouseAxes, PadAxes, PadButtons, type FInputManifest } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";
import { CSProjectCodeHost } from "../../../Modules/ContentBrowser/Source/ProjectCodeHost";

export { GraphicsPath, DefaultGraphics, ParseGraphicsPreferences as CheckGraphics, type FGraphicsPreferences } from "../../../../CSEngine/Core/Source/Engine/Projects/GraphicsPreferences";

/** Keeps the original JSON object so fields owned by plugins survive editing. */
export class CSPreferenceFile<T extends object> {
	private _expected: string | undefined;
	public constructor(public readonly Path: string, public Value: T, private readonly _check: (text: string) => unknown) {}
	public async Load(): Promise<void> {
		const text = await new CSProjectCodeHost().Read(this.Path);
		this._check(text);
		this.Value = JSON.parse(text) as T;
		this._expected = text;
	}
	public get Dirty(): boolean { return this._expected === undefined || this.TextInternal() !== this._expected; }
	/** Puts the in-memory value back to the last text read from or written to disk. */
	public Revert(): void {
		if (this._expected === undefined) return;
		this.Value = JSON.parse(this._expected) as T;
	}
	public async Save(): Promise<void> {
		const text = this.TextInternal();
		this._check(text);
		if (this._expected === undefined) {
			const response = await fetch("/cse-create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ Path: this.Path, Text: text }) });
			const result = await response.json() as { Error?: string; Path?: string; };
			if (!response.ok || result.Path !== this.Path) throw new Error(result.Error ?? "The settings could not be created.");
		} else await new CSProjectCodeHost().Write(this.Path, text, this._expected);
		this._expected = text;
	}
	private TextInternal(): string {
		// Unchanged documents retain their exact formatting, including unknown fields.
		if (this._expected !== undefined && JSON.stringify(this.Value) === JSON.stringify(JSON.parse(this._expected))) return this._expected;
		return JSON.stringify(this.Value, null, "\t") + "\n";
	}
}

export function InputFile(path: string): CSPreferenceFile<FInputManifest> {
	return new CSPreferenceFile(path, { FileVersion: 1, Name: "Input", DefaultMap: "Default", ActionMaps: [{ Name: "Default", Actions: [] }] }, CheckInput);
}

/** Rejects invalid authoring rather than silently accepting a normalized runtime copy. */
export function CheckInput(text: string): FInputManifest {
	const manifest = ParseInputManifest(text);
	if (!manifest.Name.trim() || manifest.ActionMaps.some((map) => !map.Name.trim() || map.Actions.some((action) => !action.Name.trim()))) throw new Error("Give each input file, map and action a name.");
	for (const map of manifest.ActionMaps) for (const action of map.Actions) {
		if ([...action.Default.Keyboard, action.Default.Gamepad, ...(action.Default.Additional ?? [])].filter((code) => ![...MouseAxes, ...PadButtons, ...PadAxes].includes(code)).some((key) => key !== "" && !/^(Key[A-Z]|Digit\d|Numpad\w+|Arrow(Up|Down|Left|Right)|F([1-9]|1\d|2[0-4])|Mouse[0-4]|Space|Enter|Tab|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Meta(Left|Right)|CapsLock|NumLock|ScrollLock|Pause|PrintScreen|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Intl\w+)$/.test(key))) throw new Error("Enter a key code such as KeyW or Space, or select a mouse or joystick control.");
	}
	return manifest;
}

/** @deprecated Use CSPreferenceFile. */
export { CSPreferenceFile as PreferenceFile };
