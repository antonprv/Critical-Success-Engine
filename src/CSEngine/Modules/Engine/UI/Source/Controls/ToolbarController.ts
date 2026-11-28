// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FToolbarButton {
	Id: string;
	Label: string;
	/** A button that stays down until clicked again (TBSTYLE_CHECK). */
	Toggle?: boolean;
	/** Toggle buttons sharing a group act like radio buttons (TBSTYLE_CHECKGROUP). */
	Group?: string;
	Pressed?: boolean;
	Disabled?: boolean;
}

export interface FToolbarOptions extends FControlOptions {
	Buttons: FToolbarButton[];
}

export type FToolbarEvents = { click: [id: string]; toggle: [id: string, pressed: boolean]; };

export class CSToolbarController extends CSControlBase<FToolbarEvents> {
	public readonly Buttons: FToolbarButton[];

	public constructor(options: FToolbarOptions) {
		super(options);
		this.Buttons = options.Buttons;
	}

	public IsPressed(id: string): boolean {
		return this.FindInternal(id)?.Pressed === true;
	}

	public SetDisabled(id: string, disabled: boolean): void {
		const button = this.FindInternal(id);
		if (button) button.Disabled = disabled;
	}

	public Click(id: string): void {
		const button = this.FindInternal(id);
		if (!this.Enabled || !button || button.Disabled) return;
		if (button.Toggle) this.ToggleButtonInternal(button);
		this.EmitProtected("click", id);
	}

	private ToggleButtonInternal(button: FToolbarButton): void {
		if (!button.Group) {
			this.SetPressedInternal(button, !button.Pressed);
			return;
		}
		if (button.Pressed) return;
		for (const other of this.Buttons) {
			if (other.Group === button.Group && other.Pressed) this.SetPressedInternal(other, false);
		}
		this.SetPressedInternal(button, true);
	}

	private SetPressedInternal(button: FToolbarButton, pressed: boolean): void {
		button.Pressed = pressed;
		this.EmitProtected("toggle", button.Id, pressed);
	}

	private FindInternal(id: string): FToolbarButton | undefined {
		return this.Buttons.find((b) => b.Id === id);
	}
}

/** @deprecated Use FToolbarEvents. */
export type { FToolbarEvents as ToolbarEvents };

/** @deprecated Use FToolbarOptions. */
export type { FToolbarOptions as ToolbarOptions };

/** @deprecated Use FToolbarButton. */
export type { FToolbarButton as ToolbarButton };

export { CSToolbarController as ToolbarController };
