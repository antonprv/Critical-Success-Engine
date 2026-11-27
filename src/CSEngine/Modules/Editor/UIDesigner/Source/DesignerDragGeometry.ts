// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { EAnchorMode, type FLayoutNode } from "@cse/ui";

export type EDesignerDragHandle = "move" | "right" | "bottom" | "corner";

/** One axis of a drag: `move` shifts the widget, `grow` moves its far edge. Offsets are relative to the anchor. */
function DragAxis(mode: EAnchorMode | undefined, offset: number, size: number, far: number | undefined, move: number, grow: number): { offset: number; size: number; far?: number; } {
	switch (mode) {
		case EAnchorMode.End: return { offset: offset - move - grow, size: size + grow };
		case EAnchorMode.Center: return { offset: offset + move + grow / 2, size: size + grow };
		case EAnchorMode.Stretch: return { offset: offset + move, size, far: (far ?? 0) - move - grow };
		default: return { offset: offset + move, size: size + grow };
	}
}

export function ApplyWidgetDrag(node: FLayoutNode, start: FLayoutNode, dx: number, dy: number, handle: EDesignerDragHandle, grid: number, snapValue: (value: number) => number): void {
	const moveX = handle === "move", moveY = handle === "move";
	const sizeX = handle === "right" || handle === "corner", sizeY = handle === "bottom" || handle === "corner";
	const x = DragAxis(start.AnchorX, start.X, start.Width, start.Right, moveX ? dx : 0, sizeX ? dx : 0);
	const y = DragAxis(start.AnchorY, start.Y, start.Height, start.Bottom, moveY ? dy : 0, sizeY ? dy : 0);
	// Only what the drag changes snaps to the grid: a move keeps an off-grid size, a resize an off-grid position.
	const snap = (value: number, before: number | undefined): number => (value === before ? value : snapValue(value));
	node.X = snap(x.offset, start.X);
	node.Y = snap(y.offset, start.Y);
	node.Width = FMath.Max(grid, snap(x.size, start.Width));
	node.Height = FMath.Max(grid, snap(y.size, start.Height));
	if (x.far !== undefined) node.Right = snap(x.far, start.Right);
	if (y.far !== undefined) node.Bottom = snap(y.far, start.Bottom);
}

/** @deprecated Use EDesignerDragHandle. */
export type { EDesignerDragHandle as DragHandle };
