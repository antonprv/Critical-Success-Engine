// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

/** Vista and 7 colour the bar by state (PBST_NORMAL / PBST_PAUSED / PBST_ERROR): green, yellow, red. */
export const enum EProgressState {
	Normal = 0,
	Paused,
	Error,
}

export interface FProgressBarOptions extends FControlOptions {
	Min?: number;
	Max?: number;
	Value?: number;
	StepSize?: number;
	Marquee?: boolean;
	State?: EProgressState;
	/** "boot" draws the XP start-up capsule; anything else the kit's own bar. */
	Variant?: string;
}

export type FProgressBarEvents = {
	change: [value: number];
	complete: [];
	"state-change": [state: EProgressState];
	"marquee-change": [marquee: boolean];
};

export class CSProgressBarController extends CSControlBase<FProgressBarEvents> {
	public readonly Min: number;
	public readonly Max: number;
	public StepSize: number;
	public readonly Variant: string;

	private _value: number;
	private _marquee: boolean;
	private _state: EProgressState;

	public constructor(options: FProgressBarOptions = {}) {
		super(options);
		this.Min = options.Min ?? 0;
		this.Max = options.Max ?? 100;
		this.StepSize = options.StepSize ?? 10;
		this.Variant = options.Variant ?? "default";
		this._value = this.ClampInternal(options.Value ?? this.Min);
		this._marquee = options.Marquee ?? false;
		this._state = options.State ?? EProgressState.Normal;
	}

	public get Value(): number { return this._value; }
	public get Marquee(): boolean { return this._marquee; }
	public get State(): EProgressState { return this._state; }

	public get Percent(): number {
		return this.Max === this.Min ? 0 : ((this._value - this.Min) / (this.Max - this.Min)) * 100;
	}

	public SetValue(value: number): void {
		const clamped = this.ClampInternal(value);
		if (clamped === this._value) return;
		this._value = clamped;
		this.EmitProtected("change", clamped);
		if (clamped === this.Max) this.EmitProtected("complete");
	}

	public Step(): void {
		this.SetValue(this._value + this.StepSize);
	}

	public SetMarquee(marquee: boolean): void {
		if (this._marquee === marquee) return;
		this._marquee = marquee;
		this.EmitProtected("marquee-change", marquee);
	}

	public SetState(state: EProgressState): void {
		if (this._state === state) return;
		this._state = state;
		this.EmitProtected("state-change", state);
	}

	private ClampInternal(value: number): number {
		return FMath.Min(this.Max, FMath.Max(this.Min, value));
	}
}

/** @deprecated Use FProgressBarEvents. */
export type { FProgressBarEvents as ProgressBarEvents };

/** @deprecated Use FProgressBarOptions. */
export type { FProgressBarOptions as ProgressBarOptions };

/** @deprecated Use EProgressState. */
export { EProgressState as ProgressState };

export { CSProgressBarController as ProgressBarController };
