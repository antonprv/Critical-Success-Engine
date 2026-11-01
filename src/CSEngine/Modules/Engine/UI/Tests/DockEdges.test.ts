// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CoupleDockEdges } from "../Source/Controls/DockEdges";
import { ResizeEdge, WindowController, WindowState } from "../Source/Controls/WindowController";

function Window(x: number, y: number, width: number, height: number): WindowController {
	return new WindowController({ X: x, Y: y, Width: width, Height: height, MinWidth: 120, MinHeight: 60 });
}

describe("CoupleDockEdges", () => {
	it("does nothing until a border drag has started", () => {
		const left = Window(0, 0, 200, 200);
		const right = Window(200, 0, 200, 200);
		expect(left.ResizeEdge).toBeNull();
		expect(left.ResizeStart).toBeNull();
		CoupleDockEdges([left, right], left);
		expect(right.X).toBe(200);
	});

	it("gives a shared right or bottom edge to the neighbour, and stops at its minimum", () => {
		const left = Window(0, 0, 200, 200);
		const right = Window(200, 0, 200, 200);
		const below = Window(0, 400, 200, 100);
		const beside = Window(200, 400, 200, 80);
		const hidden = Window(200, 0, 200, 200);
		hidden.SetVisible(false);
		const closed = Window(200, 0, 200, 200);
		closed.RequestClose();
		const minimized = Window(200, 0, 200, 200);
		minimized.Minimize();
		expect(minimized.State).toBe(WindowState.Minimized);
		left.BeginResize(ResizeEdge.Right, 200, 20);
		left.ResizeTo(240, 20);
		CoupleDockEdges([left, right, below, beside, hidden, closed, minimized], left);
		expect(right.X).toBe(left.X + left.Width);
		expect(right.X + right.Width).toBe(400);
		left.ResizeTo(320, 20);
		CoupleDockEdges([left, right, below, beside, hidden, closed, minimized], left);
		expect(right.X).toBe(left.X + left.Width);
		expect(right.X + right.Width).toBe(400);
		const lone = Window(0, 0, 200, 200);
		const other = Window(200, 0, 200, 200);
		lone.BeginResize(ResizeEdge.Right, 200, 10);
		lone.ResizeTo(230, 10);
		CoupleDockEdges([other], lone);
		expect(other.X).toBe(200);
		lone.EndResize();
		expect(below.Y).toBe(400);
		expect(beside.X).toBe(200);
		left.EndResize();
		left.BeginResize(ResizeEdge.Bottom, 20, left.Y + left.Height);
		left.ResizeTo(20, left.Y + left.Height + 30);
		CoupleDockEdges([left, below], left);
		expect(below.Y).toBe(400);
		left.EndResize();
		const edge = left.X;
		left.BeginResize(ResizeEdge.Left, edge, 20);
		left.ResizeTo(edge - 20, 20);
		CoupleDockEdges([left], left);
		left.EndResize();

		const wide = Window(0, 0, 200, 200);
		const narrow = Window(200, 0, 120, 200);
		wide.BeginResize(ResizeEdge.Right, 200, 20);
		wide.ResizeTo(400, 20);
		CoupleDockEdges([wide, narrow], wide);
		expect(narrow.Width).toBe(narrow.MinWidth);
		expect(wide.X + wide.Width).toBe(narrow.X);
		wide.EndResize();

		const top = Window(0, 0, 200, 150);
		const bottom = Window(0, 150, 200, 150);
		top.BeginResize(ResizeEdge.Bottom, 20, 150);
		top.ResizeTo(20, 180);
		CoupleDockEdges([top, bottom], top);
		expect(bottom.Y).toBe(top.Y + top.Height);
		expect(bottom.Y + bottom.Height).toBe(300);
		top.EndResize();
	});

	it("gives a shared left or top edge to the neighbour, and stops at its minimum", () => {
		const left = Window(0, 0, 200, 200);
		const right = Window(200, 0, 200, 200);
		right.BeginResize(ResizeEdge.Left, 200, 20);
		right.ResizeTo(160, 20);
		CoupleDockEdges([left, right], right);
		expect(left.X + left.Width).toBe(right.X);
		expect(left.X).toBe(0);
		right.EndResize();

		const small = Window(0, 0, 120, 200);
		const grown = Window(120, 0, 200, 200);
		grown.BeginResize(ResizeEdge.Left, 120, 20);
		grown.ResizeTo(0, 20);
		CoupleDockEdges([small, grown], grown);
		expect(small.Width).toBe(small.MinWidth);
		expect(grown.X).toBe(small.X + small.Width);
		grown.EndResize();

		const upper = Window(0, 0, 200, 150);
		const lower = Window(0, 150, 200, 150);
		lower.BeginResize(ResizeEdge.Top, 20, 150);
		lower.ResizeTo(20, 120);
		CoupleDockEdges([upper, lower], lower);
		expect(upper.Y + upper.Height).toBe(lower.Y);
		expect(upper.Y).toBe(0);
		lower.EndResize();

		const short = Window(0, 0, 200, 60);
		const tall = Window(0, 60, 200, 150);
		tall.BeginResize(ResizeEdge.TopLeft, 0, 60);
		tall.ResizeTo(-40, 0);
		CoupleDockEdges([short, tall], tall);
		expect(short.Height).toBe(short.MinHeight);
		expect(tall.Y).toBe(short.Y + short.Height);
		tall.EndResize();
	});
});
