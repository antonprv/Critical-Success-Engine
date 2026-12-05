// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSControlBase, type FControlOptions } from "../Core/ControlBase";
import { CSCancelableEvent } from "../Core/EventHub";

export const enum EWindowState {
	Normal = 0,
	Minimized,
	Maximized,
}

/** Which border is being dragged: bit flags, corners are two edges at once. */
export const enum EResizeEdge {
	Left = 1,
	Right = 2,
	Top = 4,
	Bottom = 8,
	TopLeft = 5,
	TopRight = 6,
	BottomLeft = 9,
	BottomRight = 10,
}

export interface FWindowOptions extends FControlOptions {
	Title?: string;
	X?: number;
	Y?: number;
	Width?: number;
	Height?: number;
	MinWidth?: number;
	MinHeight?: number;
	Resizable?: boolean;
	Minimizable?: boolean;
	Maximizable?: boolean;
	Closable?: boolean;
	/** Whether the title bar offers the panel preview and size menu. */
	MenuButton?: boolean;
	/** No title bar, border, shadow or resize edges: the window is just a surface (the host's own window is the frame). */
	Frameless?: boolean;
}

export interface FArea { Width: number; Height: number; }

export type FWindowEvents = {
	move: [x: number, y: number];
	resize: [width: number, height: number];
	"state-change": [state: EWindowState];
	closing: [event: CSCancelableEvent];
	close: [];
	activate: [];
	deactivate: [];
	"drag-start": [];
	"drag-end": [];
	"resize-start": [];
	"resize-end": [];
	"dialog-result": [result: string];
	chrome: [preview: string, size: number];
};

interface FWindowBounds { X: number; Y: number; Width: number; Height: number; }

/** A top-level window: title bar buttons, moving by the title bar, resizing by the borders, closing with a veto. */
export class CSWindowController extends CSControlBase<FWindowEvents> {
	public Title: string;
	public readonly MinWidth: number;
	public readonly MinHeight: number;
	public Resizable: boolean;
	public Minimizable: boolean;
	public Maximizable: boolean;
	public Closable: boolean;
	public MenuButton: boolean;
	public Frameless: boolean;
	/** Keeps the subtree mounted on hide so a live frame retains its document. */
	public KeepMountedWhenHidden = false;
	/** How crowded the panel's preview is: small, medium or large. */
	public Preview = "medium";
	/** 0 to 100, the panel menu's size slider. */
	public Size = 50;

	private _x: number;
	private _y: number;
	private _width: number;
	private _height: number;
	private _state = EWindowState.Normal;
	private _active = false;
	private _closed = false;
	private _normalBounds: FWindowBounds | null = null;
	private _stateBeforeMinimize = EWindowState.Normal;
	private _drag: { OffsetX: number; OffsetY: number; } | null = null;
	private _resize: { Edge: EResizeEdge; StartX: number; StartY: number; Start: FWindowBounds; } | null = null;

	public constructor(options: FWindowOptions = {}) {
		super(options);
		this.Title = options.Title ?? "";
		this._x = options.X ?? 0;
		this._y = options.Y ?? 0;
		this._width = options.Width ?? 320;
		this._height = options.Height ?? 240;
		this.MinWidth = options.MinWidth ?? 120;
		this.MinHeight = options.MinHeight ?? 60;
		this.Resizable = options.Resizable ?? true;
		this.Minimizable = options.Minimizable ?? true;
		this.Maximizable = options.Maximizable ?? true;
		this.Closable = options.Closable ?? true;
		this.MenuButton = options.MenuButton ?? false;
		this.Frameless = options.Frameless ?? false;
	}

	public get X(): number { return this._x; }
	public get Y(): number { return this._y; }
	public get Width(): number { return this._width; }
	public get Height(): number { return this._height; }
	public get State(): EWindowState { return this._state; }
	public get Active(): boolean { return this._active; }
	public get Closed(): boolean { return this._closed; }
	public get Dragging(): boolean { return this._drag !== null; }
	public get Resizing(): boolean { return this._resize !== null; }
	/** The border under the pointer, or null when the window is not being resized. */
	public get ResizeEdge(): EResizeEdge | null { return this._resize?.Edge ?? null; }
	/** Bounds at the moment the border drag started. */
	public get ResizeStart(): FWindowBounds | null {
		const start = this._resize?.Start;
		return start ? { X: start.X, Y: start.Y, Width: start.Width, Height: start.Height } : null;
	}

	//#region bounds

	public MoveTo(x: number, y: number): void {
		if (x === this._x && y === this._y) return;
		this._x = x;
		this._y = y;
		this.EmitProtected("move", x, y);
	}

	public SetSize(width: number, height: number): void {
		const w = FMath.Max(this.MinWidth, width);
		const h = FMath.Max(this.MinHeight, height);
		if (w === this._width && h === this._height) return;
		this._width = w;
		this._height = h;
		this.EmitProtected("resize", w, h);
	}

	private SetBoundsInternal(bounds: FWindowBounds): void {
		this.MoveTo(bounds.X, bounds.Y);
		this.SetSize(bounds.Width, bounds.Height);
	}

	//#endregion

	//#region state

	public Minimize(): void {
		if (!this.Minimizable || this._state === EWindowState.Minimized) return;
		this._stateBeforeMinimize = this._state;
		this.SetStateInternal(EWindowState.Minimized);
	}

	/** Fills `area` (the desktop or the parent's client area). */
	public Maximize(area: FArea): void {
		if (!this.Maximizable || this._state === EWindowState.Maximized) return;
		// Bounds are "normal" when the window is normal, or minimized from normal (minimizing doesn't move it).
		const wasNormal = this._state === EWindowState.Normal || this._stateBeforeMinimize === EWindowState.Normal;
		if (wasNormal) this._normalBounds = { X: this._x, Y: this._y, Width: this._width, Height: this._height };
		this.SetBoundsInternal({ X: 0, Y: 0, Width: area.Width, Height: area.Height });
		this.SetStateInternal(EWindowState.Maximized);
	}

	/** From minimized: back to what it was before. From maximized: back to the normal bounds. */
	public Restore(): void {
		if (this._state === EWindowState.Minimized) {
			this.SetStateInternal(this._stateBeforeMinimize);
		} else if (this._state === EWindowState.Maximized) {
			this.SetBoundsInternal(this._normalBounds!);
			this.SetStateInternal(EWindowState.Normal);
		}
	}

	public ToggleMaximize(area: FArea): void {
		if (this._state === EWindowState.Maximized) this.Restore();
		else this.Maximize(area);
	}

	private SetStateInternal(state: EWindowState): void {
		this._state = state;
		this.EmitProtected("state-change", state);
	}

	/** Asks subscribers first ("closing" can be canceled); returns whether the window closed. */
	public RequestClose(): boolean {
		if (!this.Closable || this._closed) return false;
		const closing = new CSCancelableEvent();
		this.EmitProtected("closing", closing);
		if (closing.Canceled) return false;
		this._closed = true;
		this.EmitProtected("close");
		return true;
	}

	/** Closes just this window with a dialog result: hides it (Show brings it back) and reports the result. */
	public CloseWith(result: string): void {
		this.SetVisible(false);
		this.EmitProtected("dialog-result", result);
		this.EmitProtected("close");
	}

	/** Shows a window again after its close box or its menu entry hid it. */
	public Reopen(): void {
		this._closed = false;
		this.SetVisible(true);
	}

	public SetChrome(preview: string, size: number): void {
		this.Preview = preview;
		this.Size = size;
		this.EmitProtected("chrome", preview, size);
	}

	/** Set by the WindowManager. */
	public SetActive(active: boolean): void {
		if (this._active === active) return;
		this._active = active;
		this.EmitProtected(active ? "activate" : "deactivate");
	}

	//#endregion

	//#region dragging the title bar

	public BeginDrag(pointerX: number, pointerY: number): void {
		if (this._state !== EWindowState.Normal) return;
		this._drag = { OffsetX: pointerX - this._x, OffsetY: pointerY - this._y };
		this.EmitProtected("drag-start");
	}

	public DragTo(pointerX: number, pointerY: number): void {
		if (!this._drag) return;
		this.MoveTo(pointerX - this._drag.OffsetX, pointerY - this._drag.OffsetY);
	}

	public EndDrag(): void {
		if (!this._drag) return;
		this._drag = null;
		this.EmitProtected("drag-end");
	}

	//#endregion

	//#region resizing by a border

	public BeginResize(edge: EResizeEdge, pointerX: number, pointerY: number): void {
		if (!this.Resizable || this._state !== EWindowState.Normal) return;
		this._resize = { Edge: edge, StartX: pointerX, StartY: pointerY, Start: { X: this._x, Y: this._y, Width: this._width, Height: this._height } };
		this.EmitProtected("resize-start");
	}

	public ResizeTo(pointerX: number, pointerY: number): void {
		if (!this._resize) return;
		const { Edge, Start } = this._resize;
		const [x, width] = ResizeAxis(Start.X, Start.Width, pointerX - this._resize.StartX, this.MinWidth, (Edge & EResizeEdge.Left) !== 0, (Edge & EResizeEdge.Right) !== 0);
		const [y, height] = ResizeAxis(Start.Y, Start.Height, pointerY - this._resize.StartY, this.MinHeight, (Edge & EResizeEdge.Top) !== 0, (Edge & EResizeEdge.Bottom) !== 0);
		this.SetBoundsInternal({ X: x, Y: y, Width: width, Height: height });
	}

	public EndResize(): void {
		if (!this._resize) return;
		this._resize = null;
		this.EmitProtected("resize-end");
	}

	//#endregion
}

/** One axis of a border drag: the near edge moves the origin, the far edge only the size; never below `min`. */
function ResizeAxis(start: number, size: number, delta: number, min: number, near: boolean, far: boolean): [number, number] {
	if (near) {
		const newSize = FMath.Max(min, size - delta);
		return [start + size - newSize, newSize];
	}
	return [start, far ? FMath.Max(min, size + delta) : size];
}

/** @deprecated Use FWindowEvents. */
export type { FWindowEvents as WindowEvents };

/** @deprecated Use FWindowOptions. */
export type { FWindowOptions as WindowOptions };

/** @deprecated Use FArea. */
export type { FArea as Area };

/** @deprecated Use EWindowState. */
export { EWindowState as WindowState };

/** @deprecated Use EResizeEdge. */
export { EResizeEdge as ResizeEdge };

export { CSWindowController as WindowController };
