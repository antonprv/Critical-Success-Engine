// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { CSUiDocument } from "../Documents/UiDocument";
import type { CSUiManager } from "../Documents/UiManager";
import { EngineSettingsId } from "./EngineScreens";
import type { IUiChannels } from "./GameUi";

export { EngineSettingsId } from "./EngineScreens";

type FSettingValue = boolean | number | string;

/** A setting as the game describes it (the engine's SettingDefinition). */
interface FSettingsScreenDefinition {
	Key: string;
	Label: string;
	Category: string;
	Kind: "Toggle" | "Number" | "Choice";
	Default: FSettingValue;
	Min?: number;
	Max?: number;
	Step?: number;
	Choices?: string[];
}

const Channel = "settings";

/** How many decimals a step shows (0.1: one). */
const Decimals = (step = 1): number => (String(step).split(".")[1] ?? "").length;

/**
 * The settings screen (the engine's EngineSettings document): the game's general and own settings with their values;
 * the player picks one and changes it with Less and More. The game is told at once; it keeps the values (in its
 * SettingsStorage) - this screen only shows them.
 */
export class CSSettingsScreen {
	private _settings: FSettingsScreenDefinition[] = [];
	private _values: Record<string, FSettingValue> = {};
	private _picked = -1;
	private readonly _off: () => void;

	public constructor(private readonly _manager: CSUiManager, private readonly _channels: IUiChannels, private readonly _openControls: () => void = () => undefined) {
		this._off = _channels.On(Channel, (payload) => this.ReceiveInternal(payload as { op: string; definitions: FSettingsScreenDefinition[]; values: Record<string, FSettingValue>; }));
		_manager.Events.On("shown", (id, document) => { if (id === EngineSettingsId) this.WireInternal(document); });
	}

	/** The values as last told by the game (and changed here). */
	public get Values(): Record<string, FSettingValue> { return this._values; }

	public Open(): void {
		void this._manager.Show(EngineSettingsId).then(() => this.DrawInternal());
	}

	public Dispose(): void {
		this._off();
	}

	private ReceiveInternal(message: { op: string; definitions: FSettingsScreenDefinition[]; values: Record<string, FSettingValue>; }): void {
		if (message.op !== "definitions") return;
		this._settings = message.definitions;
		this._values = { ...message.values };
		this.DrawInternal();
	}

	private WireInternal(screen: CSUiDocument): void {
		screen.On("Settings", "selection-change", (indices) => { this._picked = (indices as number[])[0] ?? -1; });
		screen.On("LessButton", "click", () => this.ChangeInternal(-1));
		screen.On("MoreButton", "click", () => this.ChangeInternal(1));
		screen.On("BackButton", "click", () => this._manager.Hide(EngineSettingsId));
		screen.On("ControlsButton", "click", () => this._openControls());
	}

	private ChangeInternal(direction: 1 | -1): void {
		const setting = this._settings[this._picked];
		if (!setting) return;
		const value = this.NextInternal(setting, this._values[setting.Key] ?? setting.Default, direction);
		this._values[setting.Key] = value;
		this._channels.Post(Channel, { op: "set", key: setting.Key, value });
		this.DrawInternal();
	}

	private NextInternal(setting: FSettingsScreenDefinition, value: FSettingValue, direction: 1 | -1): FSettingValue {
		switch (setting.Kind) {
			case "Toggle":
				return !value;
			case "Choice": {
				const choices = setting.Choices ?? [];
				const index = FMath.Min(choices.length - 1, FMath.Max(0, choices.indexOf(String(value)) + direction));
				return choices[index]!;
			}
			case "Number": {
				const next = FMath.Min(setting.Max ?? Infinity, FMath.Max(setting.Min ?? -Infinity, Number(value) + direction * (setting.Step ?? 1)));
				return Number(next.toFixed(Decimals(setting.Step)));
			}
		}
	}

	private TextInternal(setting: FSettingsScreenDefinition): string {
		const value = this._values[setting.Key] ?? setting.Default;
		const shown = setting.Kind === "Toggle" ? (value ? "On" : "Off")
			: setting.Kind === "Number" ? Number(value).toFixed(Decimals(setting.Step)) : String(value);
		return `[${setting.Category}] ${setting.Label}: ${shown}`;
	}

	/** Redraws the list on an open screen, keeping the picked row. */
	private DrawInternal(): void {
		const screen = this._manager.Get(EngineSettingsId);
		if (!screen) return;
		const list = screen.Controller<{ SetItems(items: { text: string; }[]): void; Select(indices: Iterable<number>): void; }>("Settings");
		const picked = this._picked;
		list.SetItems(this._settings.map((setting) => ({ text: this.TextInternal(setting) })));
		if (picked >= 0) list.Select([picked]);
	}
}

export { CSSettingsScreen as SettingsScreen };
