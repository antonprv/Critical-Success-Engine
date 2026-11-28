// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSEventHub } from "../Core/EventHub";
import { EWindowState, type CSWindowController } from "./WindowController";

export interface FWindowManagerOptions {
	/** How far a cascaded window is placed from the one under it. */
	CascadeOffset?: number;
}

export type FWindowManagerEvents = { "active-change": [window: CSWindowController | null]; };

/** The desktop's window stack: z-order, the one active window, and who becomes active when it goes away. */
export class CSWindowManager {
	public readonly Events = new CSEventHub<FWindowManagerEvents>();

	private readonly _windows: CSWindowController[] = [];
	private readonly _taskOrder: CSWindowController[] = [];
	private readonly _unsubscribe = new Map<CSWindowController, () => void>();
	private readonly _cascadeOffset: number;
	private _active: CSWindowController | null = null;

	public constructor(options: FWindowManagerOptions = {}) {
		this._cascadeOffset = options.CascadeOffset ?? 22;
	}

	/** Bottom to top. */
	public get Windows(): readonly CSWindowController[] { return this._windows; }
	public get ActiveWindow(): CSWindowController | null { return this._active; }

	/** In the order they were added: what a taskbar shows. */
	public get TaskOrder(): readonly CSWindowController[] { return this._taskOrder; }

	/** 1 for the bottom window and up; 0 for windows the manager doesn't know. */
	public ZIndexOf(window: CSWindowController): number {
		return this._windows.indexOf(window) + 1;
	}

	public Add(window: CSWindowController, options: { Cascade?: boolean; } = {}): void {
		if (this._windows.includes(window)) return;
		const top = this._windows.at(-1);
		if (options.Cascade && top) window.MoveTo(top.X + this._cascadeOffset, top.Y + this._cascadeOffset);

		this._windows.push(window);
		this._taskOrder.push(window);
		const offClose = window.Events.On("close", () => this.Remove(window));
		const offState = window.Events.On("state-change", (state) => {
			if (state === EWindowState.Minimized && window === this._active) this.ActivateTopmostInternal();
		});
		this._unsubscribe.set(window, () => { offClose(); offState(); });
		this.Activate(window);
	}

	public Remove(window: CSWindowController): void {
		const index = this._windows.indexOf(window);
		if (index < 0) return;
		this._windows.splice(index, 1);
		this._taskOrder.splice(this._taskOrder.indexOf(window), 1);
		this._unsubscribe.get(window)!();
		this._unsubscribe.delete(window);
		if (window === this._active) this.ActivateTopmostInternal();
	}

	/** Brings the window to the top and makes it the active one; a minimized window is restored first. */
	public Activate(window: CSWindowController): void {
		const index = this._windows.indexOf(window);
		if (index < 0) return;
		if (window.State === EWindowState.Minimized) window.Restore();

		this._windows.splice(index, 1);
		this._windows.push(window);
		this.SetActiveInternal(window);
	}

	private ActivateTopmostInternal(): void {
		const next = [...this._windows].reverse().find((w) => w.State !== EWindowState.Minimized);
		if (next) this.Activate(next);
		else this.SetActiveInternal(null);
	}

	private SetActiveInternal(window: CSWindowController | null): void {
		if (window === this._active) return;
		this._active?.SetActive(false);
		this._active = window;
		window?.SetActive(true);
		this.Events.Emit("active-change", window);
	}
}

/** @deprecated Use FWindowManagerEvents. */
export type { FWindowManagerEvents as WindowManagerEvents };

/** @deprecated Use FWindowManagerOptions. */
export type { FWindowManagerOptions as WindowManagerOptions };

export { CSWindowManager as WindowManager };
