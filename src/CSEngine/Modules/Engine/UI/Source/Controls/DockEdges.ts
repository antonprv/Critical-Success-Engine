// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EResizeEdge, CSWindowController, EWindowState } from "./WindowController";

/** How close two edges must be to count as one shared seam, in pixels. */
const Seam = 8;

/** Horizontal moves X and width. Vertical moves Y and height. */
const Horizontal = true;
const Vertical = false;

function Pos(box: FDockWindowBox, horizontal: boolean): number { return horizontal ? box.x : box.y; }
function Size(box: FDockWindowBox, horizontal: boolean): number { return horizontal ? box.w : box.h; }
function Cross(box: FDockWindowBox, horizontal: boolean): number { return horizontal ? box.y : box.x; }
function CrossSize(box: FDockWindowBox, horizontal: boolean): number { return horizontal ? box.h : box.w; }
function Min(window: CSWindowController, horizontal: boolean): number { return horizontal ? window.MinWidth : window.MinHeight; }

function LiveBox(window: CSWindowController): FDockWindowBox {
	return { window, x: window.X, y: window.Y, w: window.Width, h: window.Height };
}

function Place(window: CSWindowController, horizontal: boolean, pos: number, size: number): void {
	if (horizontal) { window.MoveTo(pos, window.Y); window.SetSize(size, window.Height); return; }
	window.MoveTo(window.X, pos);
	window.SetSize(window.Width, size);
}

function Overlap(horizontal: boolean, a: FDockWindowBox, b: FDockWindowBox): number {
	return Math.min(Cross(a, horizontal) + CrossSize(a, horizontal), Cross(b, horizontal) + CrossSize(b, horizontal)) - Math.max(Cross(a, horizontal), Cross(b, horizontal));
}

interface FDockWindowBox {
	window: CSWindowController;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Positions at the first sample of a drag. Later samples must not look the neighbours up again: they have already moved. */
const gestures = new WeakMap<CSWindowController, { key: string; boxes: FDockWindowBox[]; }>();

function Live(windows: readonly CSWindowController[]): CSWindowController[] {
	return windows.filter((window) => window.Visible && !window.Closed && window.State === EWindowState.Normal);
}

function Remember(windows: readonly CSWindowController[], dragged: CSWindowController, start: { X: number; Y: number; Width: number; Height: number; }): FDockWindowBox[] {
	const key = `${start.X}|${start.Y}|${start.Width}|${start.Height}`;
	const known = gestures.get(dragged);
	if (known?.key === key) return known.boxes;
	const boxes = Live(windows).map((window) => ({ window, x: window.X, y: window.Y, w: window.Width, h: window.Height }));
	gestures.set(dragged, { key, boxes });
	return boxes;
}

/**
 * A docked resize, as a split in PhotoCraft: the dragged edge is a seam.
 * The neighbour on that side takes the space given up and gives space back,
 * and the pair's outer edge stays where it was. A title-bar move is not a seam.
 */
export function CoupleDockEdges(windows: readonly CSWindowController[], dragged: CSWindowController): void {
	const start = dragged.ResizeStart;
	if (start === null) return;
	const edge = dragged.ResizeEdge!;
	const boxes = Remember(windows, dragged, start);
	if ((edge & EResizeEdge.Right) !== 0) ShareFar(boxes, dragged, Horizontal, start.X + start.Width);
	if ((edge & EResizeEdge.Left) !== 0) ShareNear(boxes, dragged, Horizontal, start.X);
	if ((edge & EResizeEdge.Bottom) !== 0) ShareFar(boxes, dragged, Vertical, start.Y + start.Height);
	if ((edge & EResizeEdge.Top) !== 0) ShareNear(boxes, dragged, Vertical, start.Y);
}

/** The far edge (right or bottom) moved. Neighbours that began on that seam keep their far side. */
function ShareFar(boxes: readonly FDockWindowBox[], dragged: CSWindowController, horizontal: boolean, oldSeam: number): void {
	const neighbors = Neighbors(boxes, dragged, horizontal, (box) => Math.abs(Pos(box, horizontal) - oldSeam) <= Seam);
	if (neighbors.length === 0) return;
	const now = LiveBox(dragged);
	let seam = Pos(now, horizontal) + Size(now, horizontal);
	const limit = Math.min(...neighbors.map((box) => Pos(box, horizontal) + Size(box, horizontal) - Min(box.window, horizontal)));
	if (seam > limit) {
		seam = limit;
		Place(dragged, horizontal, Pos(now, horizontal), seam - Pos(now, horizontal));
	}
	for (const box of neighbors) {
		const far = Pos(box, horizontal) + Size(box, horizontal);
		Place(box.window, horizontal, seam, far - seam);
	}
}

/** The near edge (left or top) moved. Neighbours that ended on that seam keep their near side. */
function ShareNear(boxes: readonly FDockWindowBox[], dragged: CSWindowController, horizontal: boolean, oldSeam: number): void {
	const neighbors = Neighbors(boxes, dragged, horizontal, (box) => Math.abs(Pos(box, horizontal) + Size(box, horizontal) - oldSeam) <= Seam);
	if (neighbors.length === 0) return;
	const now = LiveBox(dragged);
	let seam = Pos(now, horizontal);
	const limit = Math.max(...neighbors.map((box) => Pos(box, horizontal) + Min(box.window, horizontal)));
	if (seam < limit) {
		const far = Pos(now, horizontal) + Size(now, horizontal);
		Place(dragged, horizontal, limit, far - limit);
		seam = limit;
	}
	for (const box of neighbors) Place(box.window, horizontal, Pos(box, horizontal), seam - Pos(box, horizontal));
}

function Neighbors(boxes: readonly FDockWindowBox[], dragged: CSWindowController, horizontal: boolean, onSeam: (box: FDockWindowBox) => boolean): FDockWindowBox[] {
	const mine = boxes.find((box) => box.window === dragged);
	return boxes.filter((box) => box !== mine && onSeam(box) && mine !== undefined && Overlap(horizontal, mine, box) >= Seam);
}
