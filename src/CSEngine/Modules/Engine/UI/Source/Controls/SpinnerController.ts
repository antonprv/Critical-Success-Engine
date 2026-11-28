// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FSpinnerOptions extends FControlOptions {
	Min?: number;
	Max?: number;
	Step?: number;
	Value?: number;
	/** Stepping past an end goes round to the other end (UDS_WRAP). */
	Wrap?: boolean;
}

export type FSpinnerEvents = { change: [value: number]; };

/** Up-down control with its buddy edit box: arrows step, PageUp/PageDown step by ten, typed numbers are checked. */
export class CSSpinnerController extends CSControlBase<FSpinnerEvents> {
	public readonly Min: number;
	public readonly Max: number;
	public readonly Step: number;
	public Wrap: boolean;

	private _value: number;

	public constructor(options: FSpinnerOptions = {}) {
		super(options);
		this.Min = options.Min ?? 0;
		this.Max = options.Max ?? 100;
		this.Step = options.Step ?? 1;
		this.Wrap = options.Wrap ?? false;
		this._value = this.ClampInternal(options.Value ?? this.Min);
	}

	public get Value(): number { return this._value; }

	public SetValue(value: number): void {
		const next = this.ClampInternal(value);
		if (next === this._value) return;
		this._value = next;
		this.EmitProtected("change", next);
	}

	public Increment(): void {
		this.StepByInternal(this.Step);
	}

	public Decrement(): void {
		this.StepByInternal(-this.Step);
	}

	/** Text typed into the edit box; returns false (value unchanged) when it is not a number. */
	public CommitText(text: string): boolean {
		const parsed = parseFloat(text);
		if (!this.Enabled || Number.isNaN(parsed)) return false;
		this.SetValue(parsed);
		return true;
	}

	public KeyDown(code: string): void {
		if (!this.Enabled) return;
		switch (code) {
			case "ArrowUp": this.Increment(); break;
			case "ArrowDown": this.Decrement(); break;
			case "PageUp": this.StepByInternal(this.Step * 10); break;
			case "PageDown": this.StepByInternal(-this.Step * 10); break;
			case "Home": this.SetValue(this.Min); break;
			case "End": this.SetValue(this.Max); break;
		}
	}

	private StepByInternal(delta: number): void {
		if (!this.Enabled) return;
		const next = this._value + delta;
		if (this.Wrap && next > this.Max) this.SetValue(this.Min);
		else if (this.Wrap && next < this.Min) this.SetValue(this.Max);
		else this.SetValue(next);
	}

	private ClampInternal(value: number): number {
		return FMath.Min(this.Max, FMath.Max(this.Min, value));
	}
}

/** @deprecated Use FSpinnerEvents. */
export type { FSpinnerEvents as SpinnerEvents };

/** @deprecated Use FSpinnerOptions. */
export type { FSpinnerOptions as SpinnerOptions };

export { CSSpinnerController as SpinnerController };
