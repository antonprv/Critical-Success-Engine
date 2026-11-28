// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FMenuItem {
	Id: string;
	/** `&` marks the mnemonic: "&File" is opened with Alt+F and drawn with an underlined F. */
	Label: string;
	Shortcut?: string;
	Disabled?: boolean;
	Separator?: boolean;
	Checkable?: boolean;
	Checked?: boolean;
	Items?: FMenuItem[];
}

export interface FMenuOptions extends FControlOptions {
	Items: FMenuItem[];
}

export type FMenuEvents = {
	"open-change": [path: readonly string[]];
	invoke: [item: FMenuItem];
	"check-change": [item: FMenuItem, checked: boolean];
};

/** A menu bar with its drop-down menus and submenus, driven by mouse or keyboard like a Win32 menu. */
export class CSMenuController extends CSControlBase<FMenuEvents> {
	public readonly Items: FMenuItem[];

	private _openPath: string[] = [];
	private _highlighted: string | null = null;

	public constructor(options: FMenuOptions) {
		super(options);
		this.Items = options.Items;
	}

	/** Ids of the open menus, from the menu bar item down to the deepest open submenu. */
	public get OpenPath(): readonly string[] { return this._openPath; }
	/** The highlighted item in the deepest open menu. */
	public get HighlightedId(): string | null { return this._highlighted; }

	public static Mnemonic(label: string): string | null {
		const index = label.indexOf("&");
		return index >= 0 && index + 1 < label.length ? label[index + 1]!.toLowerCase() : null;
	}

	public static StripMnemonic(label: string): string {
		return label.replace("&", "");
	}

	public Find(id: string, items: FMenuItem[] = this.Items): FMenuItem | undefined {
		for (const item of items) {
			if (item.Id === id) return item;
			const found = item.Items ? this.Find(id, item.Items) : undefined;
			if (found) return found;
		}
		return undefined;
	}

	/** Opens a menu bar item's drop-down. */
	public Open(id: string): void {
		const top = this.Items.find((item) => item.Id === id);
		if (!top?.Items || top.Disabled) return;
		this._openPath = [id];
		this._highlighted = null;
		this.EmitProtected("open-change", this._openPath);
	}

	public Close(): void {
		if (this._openPath.length === 0) return;
		this._openPath = [];
		this._highlighted = null;
		this.EmitProtected("open-change", this._openPath);
	}

	/** Chooses an item: toggles it if checkable, reports it, closes the menu. Submenu items open instead. */
	public Invoke(id: string, level?: number): void {
		const item = this.Find(id);
		if (!item || item.Disabled || item.Separator) return;
		if (item.Items) {
			this.OpenSubmenuAt(item, level ?? this._openPath.length - 1);
			return;
		}
		if (item.Checkable) {
			item.Checked = !item.Checked;
			this.EmitProtected("check-change", item, item.Checked);
		}
		this.EmitProtected("invoke", item);
		this.Close();
	}

	public KeyDown(code: string, modifiers: { Alt?: boolean; } = {}): void {
		if (!this.Enabled) return;
		const letter = code.startsWith("Key") ? code.slice(3).toLowerCase() : null;

		if (this._openPath.length === 0) {
			if (modifiers.Alt && letter) {
				const top = this.Items.find((item) => CSMenuController.Mnemonic(item.Label) === letter);
				if (top) this.Open(top.Id);
			}
			return;
		}

		switch (code) {
			case "ArrowDown": this.MoveHighlightInternal(1); return;
			case "ArrowUp": this.MoveHighlightInternal(-1); return;
			case "ArrowRight": this.RightInternal(); return;
			case "ArrowLeft": this.LeftInternal(); return;
			case "Escape": this.BackInternal(); return;
			case "Enter": if (this._highlighted) this.Invoke(this._highlighted); return;
		}

		const match = letter ? this.CurrentItemsInternal().find((item) => this.SelectableInternal(item) && CSMenuController.Mnemonic(item.Label) === letter) : undefined;
		if (match) this.Invoke(match.Id);
	}

	private CurrentItemsInternal(): FMenuItem[] {
		return this.Find(this._openPath.at(-1)!)!.Items!;
	}

	private SelectableInternal(item: FMenuItem): boolean {
		return !item.Separator && !item.Disabled;
	}

	private MoveHighlightInternal(direction: 1 | -1): void {
		const items = this.CurrentItemsInternal().filter((item) => this.SelectableInternal(item));
		const index = items.findIndex((item) => item.Id === this._highlighted);
		const next = index < 0 ? (direction === 1 ? 0 : items.length - 1) : (index + direction + items.length) % items.length;
		this._highlighted = items[next]!.Id;
	}

	/** Opens a submenu from the menu at `level` (0 = the top drop-down), replacing deeper path segments. */
	public OpenSubmenuAt(item: FMenuItem, level: number): void {
		if (!item.Items || item.Disabled) return;
		this.SetOpenPathInternal([...this._openPath.slice(0, level + 1), item.Id]);
		this._highlighted = item.Items.find((child) => this.SelectableInternal(child))?.Id ?? null;
	}

	/** Mouse hover: opens submenus and closes deeper levels when pointing at a plain item. */
	public PointAt(item: FMenuItem, level: number): void {
		if (item.Disabled || item.Separator) return;
		const nextPath = item.Items
			? [...this._openPath.slice(0, level + 1), item.Id]
			: [...this._openPath.slice(0, level + 1)];
		this.SetOpenPathInternal(nextPath);
		this._highlighted = item.Items
			? item.Items.find((child) => this.SelectableInternal(child))?.Id ?? item.Id
			: item.Id;
	}

	private OpenSubmenuInternal(item: FMenuItem): void {
		this.OpenSubmenuAt(item, this._openPath.length - 1);
	}

	private SetOpenPathInternal(nextPath: string[]): void {
		const unchanged = nextPath.length === this._openPath.length && nextPath.every((id, index) => id === this._openPath[index]);
		this._openPath = nextPath;
		if (!unchanged) this.EmitProtected("open-change", this._openPath);
	}

	private RightInternal(): void {
		const highlighted = this._highlighted ? this.Find(this._highlighted) : undefined;
		if (highlighted?.Items) this.OpenSubmenuInternal(highlighted);
		else this.SwitchTopMenuInternal(1);
	}

	private LeftInternal(): void {
		if (this._openPath.length > 1) this.BackInternal();
		else this.SwitchTopMenuInternal(-1);
	}

	/** Escape: closes the deepest submenu (highlighting the item it came from), or the whole menu. */
	private BackInternal(): void {
		if (this._openPath.length > 1) {
			this._highlighted = this._openPath.at(-1)!;
			this._openPath = this._openPath.slice(0, -1);
			this.EmitProtected("open-change", this._openPath);
		} else {
			this.Close();
		}
	}

	private SwitchTopMenuInternal(direction: 1 | -1): void {
		const tops = this.Items.filter((item) => item.Items && !item.Disabled);
		const index = tops.findIndex((item) => item.Id === this._openPath[0]);
		this.Open(tops[(index + direction + tops.length) % tops.length]!.Id);
	}
}

/** @deprecated Use FMenuEvents. */
export type { FMenuEvents as MenuEvents };

/** @deprecated Use FMenuOptions. */
export type { FMenuOptions as MenuOptions };

/** @deprecated Use FMenuItem. */
export type { FMenuItem as MenuItem };

export { CSMenuController as MenuController };
