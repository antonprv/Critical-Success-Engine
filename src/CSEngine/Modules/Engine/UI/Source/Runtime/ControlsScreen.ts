// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { CSUiDocument } from "../Documents/UiDocument";
import type { CSUiManager } from "../Documents/UiManager";
import { BindingName } from "./BindingNames";
import { EngineControlsId } from "./EngineScreens";
import type { IUiChannels } from "./GameUi";

export { EngineControlsId } from "./EngineScreens";

type FControlBindingSlot = "KeyboardPrimary" | "KeyboardSecondary" | "Gamepad";
type FControlBinding = { Keyboard: [string, string]; Gamepad: string; };
type FControlBindingRow = { Map: string; Name: string; Label: string; Category: string; Binding: FControlBinding; };
type FControlsGameMessage =
	| { op: "bindings"; maps: { Name: string; Actions: Omit<FControlBindingRow, "Map">[]; }[]; }
	| { op: "error"; message: string; };

/** Where the screen hears the player while it waits for a binding (the browser's window and gamepads by default). */
export interface IControlsInput {
	Target: Pick<EventTarget, "addEventListener" | "removeEventListener">;
	Gamepads: () => ({ connected: boolean; buttons: readonly { value: number; }[]; axes: readonly number[]; } | null)[];
	Frame: (callback: () => void) => void;
}

const Channel = "input";
const Idle = "Pick an action, then the binding to change.";
const PadButtons = ["Pad:A", "Pad:B", "Pad:X", "Pad:Y", "Pad:LB", "Pad:RB", "Pad:LT", "Pad:RT", "Pad:Back", "Pad:Start", "Pad:LS", "Pad:RS", "Pad:DUp", "Pad:DDown", "Pad:DLeft", "Pad:DRight", "Pad:Home"];
const Sticks = ["Pad:LeftStickLeft", "Pad:LeftStickRight", "Pad:LeftStickUp", "Pad:LeftStickDown", "Pad:RightStickLeft", "Pad:RightStickRight", "Pad:RightStickUp", "Pad:RightStickDown"];

const BrowserInput = (): IControlsInput => ({
	Target: window,
	Gamepads: () => [...(navigator.getGamepads?.() ?? [])],
	Frame: (callback) => { requestAnimationFrame(callback); },
});

/**
 * The controls screen (the engine's EngineControls document): every action of the input manifest in use, by action map,
 * with its main and spare key and its gamepad binding. The player picks an action and a slot, then presses what should
 * do it: a key or mouse button for the keyboard slots, a gamepad button or stick for the gamepad one. The game rebinds
 * and keeps it (its SettingsStorage); this screen only shows and asks.
 */
export class CSControlsScreen {
	private _rows: FControlBindingRow[] = [];
	private _picked = -1;
	private _stopListening: (() => void) | null = null;
	private readonly _off: () => void;

	/** arrange: hands over to the touch controls' arranging. */
	public constructor(
		private readonly _manager: CSUiManager,
		private readonly _channels: IUiChannels,
		private readonly _input: IControlsInput = BrowserInput(),
		private readonly _arrange: () => void = () => undefined,
	) {
		this._off = _channels.On(Channel, (payload) => this.ReceiveInternal(payload as FControlsGameMessage));
		_manager.Events.On("shown", (id, document) => { if (id === EngineControlsId) this.WireInternal(document); });
	}

	public Open(): void {
		void this._manager.Show(EngineControlsId).then(() => this._channels.Post(Channel, { op: "request" }));
	}

	public Dispose(): void {
		this._off();
		this.StopListeningInternal();
	}

	private ReceiveInternal(message: FControlsGameMessage): void {
		if (message.op === "error") this.HintInternal(message.message);
		if (message.op !== "bindings") return;
		this._rows = message.maps.flatMap((map) => map.Actions.map((action) => ({ ...action, Map: map.Name })));
		this.DrawInternal();
	}

	private WireInternal(screen: CSUiDocument): void {
		screen.On("Bindings", "selection-change", (indices) => { this._picked = (indices as number[])[0] ?? -1; });
		screen.On("MainButton", "click", () => this.ListenInternal("KeyboardPrimary"));
		screen.On("SpareButton", "click", () => this.ListenInternal("KeyboardSecondary"));
		screen.On("PadButton", "click", () => this.ListenInternal("Gamepad"));
		screen.On("ResetButton", "click", () => this._channels.Post(Channel, { op: "reset" }));
		screen.On("ArrangeButton", "click", () => this._arrange());
		screen.On("BackButton", "click", () => {
			this.StopListeningInternal();
			this._manager.Hide(EngineControlsId);
		});
	}

	/** Waits for the next key or mouse button (keyboard slots) or gamepad button or stick (the gamepad slot). */
	private ListenInternal(slot: FControlBindingSlot): void {
		const row = this._rows[this._picked];
		if (!row) return;
		this.StopListeningInternal();
		const gamepad = slot === "Gamepad";
		const which = slot === "KeyboardPrimary" ? "main" : "spare";
		this.HintInternal(gamepad
			? `Press a gamepad button or push a stick for ${row.Label}. Esc cancels, Delete clears.`
			: `Press a key or a mouse button for ${row.Label} (${which}). Esc cancels, Delete clears.`);
		const bind = (code: string): void => {
			this.StopListeningInternal();
			this._channels.Post(Channel, { op: "rebind", map: row.Map, action: row.Name, slot, code });
		};

		const onKey = (event: Event): void => {
			const { code } = event as KeyboardEvent;
			event.preventDefault();
			if (code === "Escape") this.StopListeningInternal();
			else if (code === "Delete" || code === "Backspace") bind("");
			else if (!gamepad) bind(code);
		};
		const onMouse = (event: Event): void => {
			event.preventDefault();
			bind(`Mouse${(event as MouseEvent).button}`);
		};
		this._input.Target.addEventListener("keydown", onKey, { capture: true });
		if (!gamepad) this._input.Target.addEventListener("mousedown", onMouse, { capture: true });

		// The Gamepad API has no events: read it every frame; what was held when listening began doesn't count.
		const held = gamepad ? this.PadCodesInternal() : new Set<string>();
		let listening = true;
		const poll = (): void => {
			if (!listening) return;
			const pressed = [...this.PadCodesInternal()].find((code) => !held.has(code));
			for (const code of held) if (!this.PadCodesInternal().has(code)) held.delete(code);
			if (pressed) bind(pressed);
			else this._input.Frame(poll);
		};
		if (gamepad) this._input.Frame(poll);

		this._stopListening = () => {
			listening = false;
			this._input.Target.removeEventListener("keydown", onKey, { capture: true });
			this._input.Target.removeEventListener("mousedown", onMouse, { capture: true });
		};
	}

	private StopListeningInternal(): void {
		if (!this._stopListening) return;
		this._stopListening();
		this._stopListening = null;
		this.HintInternal(Idle);
	}

	/** Every gamepad button pressed past half way and stick pushed past half way, right now. */
	private PadCodesInternal(): Set<string> {
		const codes = new Set<string>();
		for (const pad of this._input.Gamepads()) {
			if (!pad?.connected) continue;
			pad.buttons.forEach((button, i) => { if (button.value > 0.5 && PadButtons[i]) codes.add(PadButtons[i]); });
			pad.axes.slice(0, 4).forEach((value, axis) => { if (FMath.Abs(value) > 0.5) codes.add(Sticks[axis * 2 + (value > 0 ? 1 : 0)]!); });
		}
		return codes;
	}

	private HintInternal(text: string): void {
		const screen = this._manager.Get(EngineControlsId);
		if (screen) (screen.Controller<{ Label: string; }>("Hint")).Label = text;
	}

	/** Redraws the list on an open screen, keeping the picked row. */
	private DrawInternal(): void {
		const screen = this._manager.Get(EngineControlsId);
		if (!screen) return;
		const list = screen.Controller<{ SetItems(items: { text: string; }[]): void; Select(indices: Iterable<number>): void; }>("Bindings");
		const picked = this._picked;
		list.SetItems(this._rows.map((row) => ({
			text: `[${row.Map} · ${row.Category}] ${row.Label}: ${BindingName(row.Binding.Keyboard[0])} · ${BindingName(row.Binding.Keyboard[1])} · ${BindingName(row.Binding.Gamepad)}`,
		})));
		if (picked >= 0) list.Select([picked]);
	}
}

export { CSControlsScreen as ControlsScreen };

/** @deprecated Use IControlsInput. */
export type { IControlsInput as ControlsInput };
