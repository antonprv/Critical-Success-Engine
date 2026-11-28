// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FStatusPanel {
	Text: string;
	/** Fixed width in pixels; panels without one share the rest. */
	Width?: number;
}

export interface FStatusBarOptions extends FControlOptions {
	Panels: FStatusPanel[];
}

export type FStatusBarEvents = { change: [index: number, text: string]; };

export class CSStatusBarController extends CSControlBase<FStatusBarEvents> {
	public readonly Panels: FStatusPanel[];

	public constructor(options: FStatusBarOptions) {
		super(options);
		this.Panels = options.Panels;
	}

	public SetText(index: number, text: string): void {
		const panel = this.Panels[index];
		if (!panel || panel.Text === text) return;
		panel.Text = text;
		this.EmitProtected("change", index, text);
	}
}

/** @deprecated Use FStatusBarEvents. */
export type { FStatusBarEvents as StatusBarEvents };

/** @deprecated Use FStatusBarOptions. */
export type { FStatusBarOptions as StatusBarOptions };

/** @deprecated Use FStatusPanel. */
export type { FStatusPanel as StatusPanel };

export { CSStatusBarController as StatusBarController };
