// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";
import { CSCancelableEvent } from "../Core/EventHub";

export interface FTabInfo {
	Id: string;
	Label: string;
	Disabled?: boolean;
}

export interface FTabsOptions extends FControlOptions {
	Tabs: FTabInfo[];
	SelectedId?: string;
}

export interface FKeyModifiers {
	Ctrl?: boolean;
	Shift?: boolean;
}

/** Cancel() keeps the current tab (e.g. a property page with invalid input). */
export class CSTabSelectingEvent extends CSCancelableEvent {
	public constructor(public readonly To: string, public readonly From: string | null) {
		super();
	}
}

export type FTabsEvents = { selecting: [event: CSTabSelectingEvent]; change: [id: string, previous: string | null]; };

export class CSTabsController extends CSControlBase<FTabsEvents> {
	public Tabs: FTabInfo[];

	private _selectedId: string | null;

	public constructor(options: FTabsOptions) {
		super(options);
		this.Tabs = options.Tabs;
		this._selectedId = options.SelectedId ?? this.Tabs.find((t) => !t.Disabled)?.Id ?? null;
	}

	public get SelectedId(): string | null { return this._selectedId; }

	public Select(id: string): void {
		if (!this.Enabled || id === this._selectedId) return;
		const tab = this.Tabs.find((t) => t.Id === id);
		if (!tab || tab.Disabled) return;

		const selecting = new CSTabSelectingEvent(id, this._selectedId);
		this.EmitProtected("selecting", selecting);
		if (selecting.Canceled) return;

		const previous = this._selectedId;
		this._selectedId = id;
		this.EmitProtected("change", id, previous);
	}

	public KeyDown(code: string, modifiers: FKeyModifiers = {}): void {
		const enabled = this.Tabs.filter((t) => !t.Disabled);
		if (!this.Enabled || enabled.length === 0) return;

		const index = enabled.findIndex((t) => t.Id === this._selectedId);
		const at = (i: number): string => enabled[(i + enabled.length) % enabled.length]!.Id;
		if (code === "ArrowRight" || (code === "Tab" && modifiers.Ctrl && !modifiers.Shift)) this.Select(at(index + 1));
		else if (code === "ArrowLeft" || (code === "Tab" && modifiers.Ctrl && modifiers.Shift)) this.Select(at(index - 1));
		else if (code === "Home") this.Select(at(0));
		else if (code === "End") this.Select(at(enabled.length - 1));
	}
}

/** @deprecated Use FTabsEvents. */
export type { FTabsEvents as TabsEvents };

/** @deprecated Use FTabsOptions. */
export type { FTabsOptions as TabsOptions };

/** @deprecated Use FKeyModifiers. */
export type { FKeyModifiers as KeyModifiers };

/** @deprecated Use FTabInfo. */
export type { FTabInfo as TabInfo };

export { CSTabSelectingEvent as TabSelectingEvent };

export { CSTabsController as TabsController };
