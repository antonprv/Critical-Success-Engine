// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FTooltipOptions extends FControlOptions {
	Text?: string;
	/** How long the pointer has to rest before the tip shows (TTDT_INITIAL). */
	Delay?: number;
	/** How long the tip stays up while the pointer rests (TTDT_AUTOPOP). */
	AutoPopDelay?: number;
}

export type FTooltipEvents = { show: []; hide: []; };

export class CSTooltipController extends CSControlBase<FTooltipEvents> {
	public Text: string;
	public Delay: number;
	public AutoPopDelay: number;

	private _shown = false;
	private _timer: ReturnType<typeof setTimeout> | undefined;

	public constructor(options: FTooltipOptions = {}) {
		super(options);
		this.Text = options.Text ?? "";
		this.Delay = options.Delay ?? 500;
		this.AutoPopDelay = options.AutoPopDelay ?? 5000;
	}

	public get Shown(): boolean { return this._shown; }

	public PointerEnter(): void {
		if (!this.Enabled) return;
		clearTimeout(this._timer);
		this._timer = setTimeout(() => this.ShowInternal(), this.Delay);
	}

	public PointerLeave(): void {
		this.HideInternal();
	}

	/** Clicking the tool hides its tip, as in Windows. */
	public PointerDown(): void {
		this.HideInternal();
	}

	private ShowInternal(): void {
		this._shown = true;
		this.EmitProtected("show");
		this._timer = setTimeout(() => this.HideInternal(), this.AutoPopDelay);
	}

	private HideInternal(): void {
		clearTimeout(this._timer);
		if (!this._shown) return;
		this._shown = false;
		this.EmitProtected("hide");
	}
}

/** @deprecated Use FTooltipEvents. */
export type { FTooltipEvents as TooltipEvents };

/** @deprecated Use FTooltipOptions. */
export type { FTooltipOptions as TooltipOptions };

export { CSTooltipController as TooltipController };
