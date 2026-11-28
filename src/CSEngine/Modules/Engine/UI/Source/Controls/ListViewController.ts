// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSControlBase, type FControlOptions } from "../Core/ControlBase";
import type { FKeyModifiers } from "./TabsController";

export const enum ESelectionMode {
	/** Rows can be focused but not selected. */
	None = 0,
	Single,
	/** Every click toggles a row (LBS_MULTIPLESEL). */
	Multiple,
	/** Explorer-style: click selects, Ctrl toggles, Shift selects a range (LBS_EXTENDEDSEL). */
	Extended,
}

export const enum ESortDirection {
	Ascending = 0,
	Descending,
}

export interface TListViewOptions<T> extends FControlOptions {
	Items: T[];
	SelectionMode?: ESelectionMode;
}

export type TListViewEvents<T> = {
	"selection-change": [indices: number[]];
	activate: [index: number, item: T];
	sort: [column: string, direction: ESortDirection];
};

/** Rows with Explorer's selection rules, keyboard navigation and column sorting. */
export class CSListViewController<T> extends CSControlBase<TListViewEvents<T>> {
	public SelectionMode: ESelectionMode;
	public PageSize = 10;

	private _items: T[];
	private _selected = new Set<number>();
	private _focusedIndex = -1;
	private _anchor = -1;
	private _sortColumn: string | null = null;
	private _sortDirection = ESortDirection.Ascending;

	public constructor(options: TListViewOptions<T>) {
		super(options);
		this._items = options.Items;
		this.SelectionMode = options.SelectionMode ?? ESelectionMode.Extended;
	}

	public get Items(): readonly T[] { return this._items; }
	public get SelectedIndices(): ReadonlySet<number> { return this._selected; }
	public get SelectedItems(): T[] { return [...this._selected].sort((a, b) => a - b).map((i) => this._items[i]!); }
	public get FocusedIndex(): number { return this._focusedIndex; }
	public get SortColumn(): string | null { return this._sortColumn; }
	public get SortDirection(): ESortDirection { return this._sortDirection; }

	private get IsMulti(): boolean {
		return this.SelectionMode === ESelectionMode.Multiple || this.SelectionMode === ESelectionMode.Extended;
	}

	public SetItems(items: T[]): void {
		this._items = items;
		this._focusedIndex = -1;
		this._anchor = -1;
		this.SetSelectionInternal(new Set());
	}

	//#region mouse

	public Click(index: number, modifiers: FKeyModifiers = {}): void {
		if (!this.Enabled || index < 0 || index >= this._items.length) return;
		this._focusedIndex = index;

		switch (this.SelectionMode) {
			case ESelectionMode.Single:
				this.SelectOnlyInternal(index);
				break;
			case ESelectionMode.Multiple:
				this.ToggleIndexInternal(index);
				break;
			case ESelectionMode.Extended:
				if (modifiers.Shift) this.SelectRangeToInternal(index, modifiers.Ctrl ?? false);
				else if (modifiers.Ctrl) this.ToggleIndexInternal(index);
				else this.SelectOnlyInternal(index);
				break;
		}
	}

	public DoubleClick(index: number): void {
		this.Click(index);
		if (this._focusedIndex === index) this.EmitProtected("activate", index, this._items[index]!);
	}

	//#endregion

	//#region keyboard

	public KeyDown(code: string, modifiers: FKeyModifiers = {}): void {
		if (!this.Enabled || this._items.length === 0) return;

		if (code === "KeyA" && modifiers.Ctrl) this.SelectAll();
		else if (code === "Enter" && this._focusedIndex >= 0) this.EmitProtected("activate", this._focusedIndex, this._items[this._focusedIndex]!);
		else if (code === "Space" && this._focusedIndex >= 0) {
			if (modifiers.Ctrl || this.SelectionMode === ESelectionMode.Multiple) this.ToggleIndexInternal(this._focusedIndex);
			else this.Click(this._focusedIndex);
		} else {
			const target = this.NavigationTargetInternal(code);
			if (target !== null) this.MoveFocusInternal(target, modifiers);
		}
	}

	private NavigationTargetInternal(code: string): number | null {
		const last = this._items.length - 1;
		const from = FMath.Max(0, this._focusedIndex);
		switch (code) {
			case "ArrowDown": return this._focusedIndex < 0 ? 0 : FMath.Min(last, from + 1);
			case "ArrowUp": return FMath.Max(0, from - 1);
			case "Home": return 0;
			case "End": return last;
			case "PageDown": return FMath.Min(last, from + this.PageSize);
			case "PageUp": return FMath.Max(0, from - this.PageSize);
			default: return null;
		}
	}

	private MoveFocusInternal(target: number, modifiers: FKeyModifiers): void {
		this._focusedIndex = target;
		if (modifiers.Ctrl || this.SelectionMode === ESelectionMode.None || this.SelectionMode === ESelectionMode.Multiple) return;
		if (modifiers.Shift && this.IsMulti) this.SelectRangeToInternal(target, false);
		else this.SelectOnlyInternal(target);
	}

	//#endregion

	//#region selection

	/** Selects these rows (a program choosing, not the player clicking: focus and anchor stay as they are). */
	public Select(indices: Iterable<number>): void {
		this.SetSelectionInternal(new Set([...indices].filter((index) => index >= 0 && index < this._items.length)));
	}

	public SelectAll(): void {
		if (!this.IsMulti) return;
		this.SetSelectionInternal(new Set(this._items.map((_, i) => i)));
	}

	public ClearSelection(): void {
		this.SetSelectionInternal(new Set());
	}

	private SelectOnlyInternal(index: number): void {
		this._anchor = index;
		this.SetSelectionInternal(new Set([index]));
	}

	private ToggleIndexInternal(index: number): void {
		this._anchor = index;
		const next = new Set(this._selected);
		if (next.has(index)) next.delete(index);
		else next.add(index);
		this.SetSelectionInternal(next);
	}

	private SelectRangeToInternal(index: number, add: boolean): void {
		if (this._anchor < 0) this._anchor = index;
		const [from, to] = [FMath.Min(this._anchor, index), FMath.Max(this._anchor, index)];
		const next = add ? new Set(this._selected) : new Set<number>();
		for (let i = from; i <= to; i++) next.add(i);
		this.SetSelectionInternal(next);
	}

	private SetSelectionInternal(next: Set<number>): void {
		const same = next.size === this._selected.size && [...next].every((i) => this._selected.has(i));
		if (same) return;
		this._selected = next;
		this.EmitProtected("selection-change", [...next].sort((a, b) => a - b));
	}

	//#endregion

	/** Sorts by a column; the same column again reverses the order. Selection, focus and anchor follow their items. */
	public SortBy(column: string, compare: (a: T, b: T) => number): void {
		this._sortDirection = column === this._sortColumn && this._sortDirection === ESortDirection.Ascending ? ESortDirection.Descending : ESortDirection.Ascending;
		this._sortColumn = column;

		const selectedItems = new Set(this.SelectedItems);
		const focusedItem = this._items[this._focusedIndex];
		const anchorItem = this._items[this._anchor];
		const sign = this._sortDirection === ESortDirection.Ascending ? 1 : -1;
		this._items = [...this._items].sort((a, b) => sign * compare(a, b));

		this._selected = new Set(this._items.flatMap((item, i) => (selectedItems.has(item) ? [i] : [])));
		this._focusedIndex = focusedItem === undefined ? -1 : this._items.indexOf(focusedItem);
		this._anchor = anchorItem === undefined ? -1 : this._items.indexOf(anchorItem);
		this.EmitProtected("sort", column, this._sortDirection);
	}
}

/** @deprecated Use TListViewOptions. */
export type { TListViewOptions as ListViewOptions };

/** @deprecated Use TListViewEvents. */
export type { TListViewEvents as ListViewEvents };

/** @deprecated Use ESelectionMode. */
export { ESelectionMode as SelectionMode };

/** @deprecated Use ESortDirection. */
export { ESortDirection as SortDirection };

export { CSListViewController as ListViewController };
