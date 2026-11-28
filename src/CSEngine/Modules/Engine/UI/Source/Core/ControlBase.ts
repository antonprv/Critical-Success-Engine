// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSEventHub, type FEventMap } from "./EventHub";

export interface FControlOptions {
	Enabled?: boolean;
	Visible?: boolean;
}

export type FControlEvents = {
	"enabled-change": [enabled: boolean];
	"visible-change": [visible: boolean];
	"focus-change": [focused: boolean];
	"hover-change": [hovered: boolean];
};

/**
 * State and events every control shares. Controllers hold all of a control's state as plain fields and flags, so
 * code can read and change it directly; the Vue components only draw it and forward DOM input.
 */
export abstract class CSControlBase<E extends FEventMap = FControlEvents> {
	public readonly Events = new CSEventHub<E & FControlEvents>();

	private _enabled: boolean;
	private _visible: boolean;
	private _focused = false;
	private _hovered = false;

	public constructor(options: FControlOptions = {}) {
		this._enabled = options.Enabled ?? true;
		this._visible = options.Visible ?? true;
	}

	public get Enabled(): boolean { return this._enabled; }
	public get Visible(): boolean { return this._visible; }
	public get Focused(): boolean { return this._focused; }
	public get Hovered(): boolean { return this._hovered; }

	public SetEnabled(enabled: boolean): void {
		if (this._enabled === enabled) return;
		this._enabled = enabled;
		if (!enabled) {
			this.Blur();
			this.HoverLeave();
			this.OnDisabled();
		}
		this.EmitControlInternal("enabled-change", enabled);
	}

	public SetVisible(visible: boolean): void {
		if (this._visible === visible) return;
		this._visible = visible;
		this.EmitControlInternal("visible-change", visible);
	}

	public Focus(): void {
		if (!this._enabled || this._focused) return;
		this._focused = true;
		this.EmitControlInternal("focus-change", true);
	}

	public Blur(): void {
		if (!this._focused) return;
		this._focused = false;
		this.OnBlur();
		this.EmitControlInternal("focus-change", false);
	}

	public HoverEnter(): void {
		if (!this._enabled || this._hovered) return;
		this._hovered = true;
		this.EmitControlInternal("hover-change", true);
	}

	public HoverLeave(): void {
		if (!this._hovered) return;
		this._hovered = false;
		this.EmitControlInternal("hover-change", false);
	}

	/** Emits one of the subclass's own events. */
	protected EmitProtected<K extends keyof E>(event: K, ...args: E[K]): void {
		this.Emit(event, ...args);
	}

	/** @deprecated Use EmitProtected. Existing subclass overrides remain in the dispatch path. */
	protected Emit<K extends keyof E>(event: K, ...args: E[K]): void {
		(this.Events as unknown as CSEventHub<E>).Emit(event, ...args);
	}

	private EmitControlInternal<K extends keyof FControlEvents>(event: K, ...args: FControlEvents[K]): void {
		(this.Events as unknown as CSEventHub<FControlEvents>).Emit(event, ...args);
	}

	/** Subclass hooks: let go of transient state (a pressed button) when focus is lost or the control is disabled. */
	protected OnBlur(): void { /* hook */ }
	protected OnDisabled(): void { /* hook */ }
}

/** @deprecated Use FControlOptions. */
export type { FControlOptions as ControlOptions };

/** @deprecated Use FControlEvents. */
export type { FControlEvents as ControlEvents };

export { CSControlBase as ControlBase };
