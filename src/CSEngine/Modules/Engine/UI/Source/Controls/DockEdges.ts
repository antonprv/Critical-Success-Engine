// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ResizeEdge, WindowController, WindowState } from "./WindowController";

/** How close two edges must be to count as one shared seam, in pixels. */
const Seam = 8;

interface Axis {
	pos(window: WindowController): number;
	size(window: WindowController): number;
	cross(window: WindowController): number;
	crossSize(window: WindowController): number;
	min(window: WindowController): number;
	place(window: WindowController, pos: number, size: number): void;
}

const Horizontal: Axis = {
	pos: (window) => window.X,
	size: (window) => window.Width,
	cross: (window) => window.Y,
	crossSize: (window) => window.Height,
	min: (window) => window.MinWidth,
	place: (window, pos, size) => { window.MoveTo(pos, window.Y); window.SetSize(size, window.Height); },
};

const Vertical: Axis = {
	pos: (window) => window.Y,
	size: (window) => window.Height,
	cross: (window) => window.X,
	crossSize: (window) => window.Width,
	min: (window) => window.MinHeight,
	place: (window, pos, size) => { window.MoveTo(window.X, pos); window.SetSize(window.Width, size); },
};

function Overlap(axis: Axis, a: WindowController, b: WindowController): number {
	return Math.min(axis.cross(a) + axis.crossSize(a), axis.cross(b) + axis.crossSize(b)) - Math.max(axis.cross(a), axis.cross(b));
}

function Live(windows: readonly WindowController[]): WindowController[] {
	return windows.filter((window) => window.Visible && !window.Closed && window.State === WindowState.Normal);
}

/**
 * A docked resize, as a split in PhotoCraft: the dragged edge is a seam.
 * The neighbour on that side takes the space given up and gives space back,
 * and the pair's outer edge stays where it was. A title-bar move is not a seam.
 */
export function CoupleDockEdges(windows: readonly WindowController[], dragged: WindowController): void {
	const start = dragged.ResizeStart;
	if (start === null) return;
	const edge = dragged.ResizeEdge!;
	const live = Live(windows);
	if ((edge & ResizeEdge.Right) !== 0) ShareFar(live, dragged, Horizontal, start.X + start.Width);
	if ((edge & ResizeEdge.Left) !== 0) ShareNear(live, dragged, Horizontal, start.X);
	if ((edge & ResizeEdge.Bottom) !== 0) ShareFar(live, dragged, Vertical, start.Y + start.Height);
	if ((edge & ResizeEdge.Top) !== 0) ShareNear(live, dragged, Vertical, start.Y);
}

/** The far edge (right or bottom) moved. Neighbours that began on that seam keep their far side. */
function ShareFar(live: readonly WindowController[], dragged: WindowController, axis: Axis, oldSeam: number): void {
	const neighbors = Neighbors(live, dragged, axis, (other) => Math.abs(axis.pos(other) - oldSeam) <= Seam);
	if (neighbors.length === 0) return;
	let seam = axis.pos(dragged) + axis.size(dragged);
	const limit = Math.min(...neighbors.map((other) => axis.pos(other) + axis.size(other) - axis.min(other)));
	if (seam > limit) {
		seam = limit;
		axis.place(dragged, axis.pos(dragged), seam - axis.pos(dragged));
	}
	for (const other of neighbors) {
		const far = axis.pos(other) + axis.size(other);
		axis.place(other, seam, far - seam);
	}
}

/** The near edge (left or top) moved. Neighbours that ended on that seam keep their near side. */
function ShareNear(live: readonly WindowController[], dragged: WindowController, axis: Axis, oldSeam: number): void {
	const neighbors = Neighbors(live, dragged, axis, (other) => Math.abs(axis.pos(other) + axis.size(other) - oldSeam) <= Seam);
	if (neighbors.length === 0) return;
	let seam = axis.pos(dragged);
	const limit = Math.max(...neighbors.map((other) => axis.pos(other) + axis.min(other)));
	if (seam < limit) {
		const far = axis.pos(dragged) + axis.size(dragged);
		axis.place(dragged, limit, far - limit);
		seam = limit;
	}
	for (const other of neighbors) axis.place(other, axis.pos(other), seam - axis.pos(other));
}

function Neighbors(live: readonly WindowController[], dragged: WindowController, axis: Axis, onSeam: (other: WindowController) => boolean): WindowController[] {
	return live.filter((other) => other !== dragged && onSeam(other) && Overlap(axis, dragged, other) >= Seam);
}
