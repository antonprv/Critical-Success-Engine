// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export const enum ECheckState {
	Unchecked = 0,
	Checked,
	/** The grey "some of them" state of three-state boxes. */
	Indeterminate,
}

export interface FCheckBoxOptions extends FControlOptions {
	Label?: string;
	State?: ECheckState;
	/** Clicking cycles through Indeterminate too (BS_AUTO3STATE). */
	ThreeState?: boolean;
}

export type FCheckBoxEvents = { change: [state: ECheckState, previous: ECheckState]; };

export class CSCheckBoxController extends CSControlBase<FCheckBoxEvents> {
	public Label: string;
	public ThreeState: boolean;

	private _state: ECheckState;

	public constructor(options: FCheckBoxOptions = {}) {
		super(options);
		this.Label = options.Label ?? "";
		this.ThreeState = options.ThreeState ?? false;
		this._state = options.State ?? ECheckState.Unchecked;
	}

	public get State(): ECheckState { return this._state; }

	public get Checked(): boolean { return this._state === ECheckState.Checked; }
	public set Checked(checked: boolean) { this.SetState(checked ? ECheckState.Checked : ECheckState.Unchecked); }

	public SetState(state: ECheckState): void {
		if (this._state === state) return;
		const previous = this._state;
		this._state = state;
		this.EmitProtected("change", state, previous);
	}

	/** What a click does: Unchecked -> Checked -> (Indeterminate if three-state) -> Unchecked. */
	public Toggle(): void {
		if (!this.Enabled) return;
		if (this._state === ECheckState.Unchecked) this.SetState(ECheckState.Checked);
		else if (this._state === ECheckState.Checked && this.ThreeState) this.SetState(ECheckState.Indeterminate);
		else this.SetState(ECheckState.Unchecked);
	}

	public KeyDown(code: string): void {
		if (code === "Space") this.Toggle();
	}
}

/** @deprecated Use FCheckBoxEvents. */
export type { FCheckBoxEvents as CheckBoxEvents };

/** @deprecated Use FCheckBoxOptions. */
export type { FCheckBoxOptions as CheckBoxOptions };

/** @deprecated Use ECheckState. */
export { ECheckState as CheckState };

export { CSCheckBoxController as CheckBoxController };
