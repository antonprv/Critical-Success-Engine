// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export const enum EMessageBoxButtons {
	Ok = 0,
	OkCancel,
	YesNo,
	YesNoCancel,
	RetryCancel,
	AbortRetryIgnore,
}

export const enum EMessageBoxResult {
	Ok = 0,
	Cancel,
	Yes,
	No,
	Retry,
	Abort,
	Ignore,
}

export const enum EMessageBoxIcon {
	None = 0,
	Information,
	Warning,
	Error,
	Question,
}

export interface FMessageBoxOptions extends FControlOptions {
	Title?: string;
	Text?: string;
	Icon?: EMessageBoxIcon;
	Buttons?: EMessageBoxButtons;
	/** Index of the button Enter presses. */
	DefaultButton?: number;
}

export type FMessageBoxEvents = { close: [result: EMessageBoxResult]; };

const ResultSets: Record<EMessageBoxButtons, EMessageBoxResult[]> = {
	[EMessageBoxButtons.Ok]: [EMessageBoxResult.Ok],
	[EMessageBoxButtons.OkCancel]: [EMessageBoxResult.Ok, EMessageBoxResult.Cancel],
	[EMessageBoxButtons.YesNo]: [EMessageBoxResult.Yes, EMessageBoxResult.No],
	[EMessageBoxButtons.YesNoCancel]: [EMessageBoxResult.Yes, EMessageBoxResult.No, EMessageBoxResult.Cancel],
	[EMessageBoxButtons.RetryCancel]: [EMessageBoxResult.Retry, EMessageBoxResult.Cancel],
	[EMessageBoxButtons.AbortRetryIgnore]: [EMessageBoxResult.Abort, EMessageBoxResult.Retry, EMessageBoxResult.Ignore],
};

const Labels: Record<EMessageBoxResult, string> = {
	[EMessageBoxResult.Ok]: "OK",
	[EMessageBoxResult.Cancel]: "Cancel",
	[EMessageBoxResult.Yes]: "Yes",
	[EMessageBoxResult.No]: "No",
	[EMessageBoxResult.Retry]: "Retry",
	[EMessageBoxResult.Abort]: "Abort",
	[EMessageBoxResult.Ignore]: "Ignore",
};

/** Modal MessageBox: one of the classic button sets, a result once a button is chosen. */
export class CSMessageBoxController extends CSControlBase<FMessageBoxEvents> {
	public Title: string;
	public Text: string;
	public Icon: EMessageBoxIcon;
	public readonly Buttons: EMessageBoxButtons;
	public readonly DefaultButton: number;

	private _result: EMessageBoxResult | null = null;

	public constructor(options: FMessageBoxOptions = {}) {
		super(options);
		this.Title = options.Title ?? "";
		this.Text = options.Text ?? "";
		this.Icon = options.Icon ?? EMessageBoxIcon.None;
		this.Buttons = options.Buttons ?? EMessageBoxButtons.Ok;
		const requested = options.DefaultButton ?? 0;
		this.DefaultButton = requested < this.Results.length ? requested : 0;
	}

	public static ResultsFor(buttons: EMessageBoxButtons): EMessageBoxResult[] {
		return [...ResultSets[buttons]];
	}

	public static Label(result: EMessageBoxResult): string {
		return Labels[result];
	}

	public get Results(): EMessageBoxResult[] { return ResultSets[this.Buttons]; }
	public get Result(): EMessageBoxResult | null { return this._result; }
	public get Closed(): boolean { return this._result !== null; }

	public Choose(result: EMessageBoxResult): void {
		if (this.Closed || !this.Results.includes(result)) return;
		this._result = result;
		this.EmitProtected("close", result);
	}

	/** Enter presses the default button. Escape is Cancel, or OK on a box with only OK; Yes/No boxes ignore it. */
	public KeyDown(code: string): void {
		if (code === "Enter") this.Choose(this.Results[this.DefaultButton]!);
		else if (code === "Escape") this.Choose(this.Buttons === EMessageBoxButtons.Ok ? EMessageBoxResult.Ok : EMessageBoxResult.Cancel);
	}
}

/** @deprecated Use FMessageBoxEvents. */
export type { FMessageBoxEvents as MessageBoxEvents };

/** @deprecated Use FMessageBoxOptions. */
export type { FMessageBoxOptions as MessageBoxOptions };

/** @deprecated Use EMessageBoxButtons. */
export { EMessageBoxButtons as MessageBoxButtons };

/** @deprecated Use EMessageBoxResult. */
export { EMessageBoxResult as MessageBoxResult };

/** @deprecated Use EMessageBoxIcon. */
export { EMessageBoxIcon as MessageBoxIcon };

export { CSMessageBoxController as MessageBoxController };
