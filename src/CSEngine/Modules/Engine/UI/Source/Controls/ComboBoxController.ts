// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface TComboOption<T> {
	Value: T;
	Label: string;
	/** Listed but not pickable (greyed out): a mouse or keyboard choice of it is ignored. */
	Disabled?: boolean;
}

export interface TComboBoxOptions<T> extends FControlOptions {
	Options: TComboOption<T>[];
	SelectedIndex?: number;
}

export type TComboBoxEvents<T> = { change: [index: number, value: T]; "open-change": [open: boolean]; };

/** Drop-down list (CBS_DROPDOWNLIST) with the Windows keyboard: arrows, Alt+arrows, F4, Enter, Escape, type-ahead. */
export class CSComboBoxController<T> extends CSControlBase<TComboBoxEvents<T>> {
	public readonly Options: TComboOption<T>[];

	private _selectedIndex: number;
	private _highlightedIndex = -1;
	private _open = false;

	public constructor(options: TComboBoxOptions<T>) {
		super(options);
		this.Options = options.Options;
		this._selectedIndex = options.SelectedIndex ?? -1;
	}

	public get SelectedIndex(): number { return this._selectedIndex; }
	public get SelectedOption(): TComboOption<T> | null { return this.Options[this._selectedIndex] ?? null; }
	public get HighlightedIndex(): number { return this._highlightedIndex; }
	public get Open(): boolean { return this._open; }

	public Toggle(): void {
		if (!this.Enabled) return;
		if (this._open) this.Close();
		else this.OpenListInternal();
	}

	public Close(): void {
		if (!this._open) return;
		this._open = false;
		this.EmitProtected("open-change", false);
	}

	/** Picks an item of the open list: selects it and closes the list. */
	public Choose(index: number): void {
		if (!this.Enabled || !this.Options[index] || this.Options[index]!.Disabled) return;
		this.SelectIndexInternal(index);
		this.Close();
	}

	/** The item under the pointer in the open list. */
	public Highlight(index: number): void {
		if (this.Options[index] && !this.Options[index]!.Disabled) this._highlightedIndex = index;
	}

	public KeyDown(code: string, modifiers: { Alt?: boolean; } = {}): void {
		if (!this.Enabled || this.Options.length === 0) return;
		if (code === "F4" || (modifiers.Alt && (code === "ArrowDown" || code === "ArrowUp"))) {
			this.Toggle();
			return;
		}

		const current = this._open ? this._highlightedIndex : this._selectedIndex;
		const target = this.TargetInternal(code, current);
		if (target !== null) {
			if (this._open) this._highlightedIndex = target;
			else this.SelectIndexInternal(target);
		} else if (this._open && code === "Enter") {
			this.Choose(this._highlightedIndex);
		} else if (code === "Escape") {
			this.Close();
		}
	}

	private TargetInternal(code: string, current: number): number | null {
		const last = this.Options.length - 1;
		switch (code) {
			case "ArrowDown": return FMath.Min(current + 1, last);
			case "ArrowUp": return FMath.Max(current - 1, 0);
			case "Home": return 0;
			case "End": return last;
		}
		return code.startsWith("Key") ? this.TypeAheadInternal(code.slice(3).toLowerCase(), current) : null;
	}

	/** The next item after `current` whose label starts with the letter, going round; null when none does. */
	private TypeAheadInternal(letter: string, current: number): number | null {
		const count = this.Options.length;
		for (let step = 1; step <= count; step++) {
			const index = (current + step + count) % count;
			if (this.Options[index]!.Label.toLowerCase().startsWith(letter)) return index;
		}
		return null;
	}

	private OpenListInternal(): void {
		this._open = true;
		this._highlightedIndex = this._selectedIndex >= 0 ? this._selectedIndex : FMath.Min(0, this.Options.length - 1);
		this.EmitProtected("open-change", true);
	}

	private SelectIndexInternal(index: number): void {
		if (index === this._selectedIndex || this.Options[index]?.Disabled) return;
		this._selectedIndex = index;
		this.EmitProtected("change", index, this.Options[index]!.Value);
	}
}

/** @deprecated Use TComboOption. */
export type { TComboOption as ComboOption };

/** @deprecated Use TComboBoxOptions. */
export type { TComboBoxOptions as ComboBoxOptions };

/** @deprecated Use TComboBoxEvents. */
export type { TComboBoxEvents as ComboBoxEvents };

export { CSComboBoxController as ComboBoxController };
