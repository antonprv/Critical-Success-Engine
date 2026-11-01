// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { Collapse, Locate, PlaceDock, PreviewShare, RemoveDock, ZoneOf, type DockItem } from "../../Source/Documents/DockTree";

function Tree(): DockItem {
	return {
		Name: "Root", Type: "split", Props: { Axis: "horizontal", Weights: [1, 1] },
		Children: [
			{ Name: "Left", Type: "panel", Props: {} },
			{
				Name: "Side", Type: "split", Props: { Axis: "vertical", Weights: [1, 2] },
				Children: [
					{ Name: "Top", Type: "panel", Props: {} },
					{ Name: "Bottom", Type: "panel", Props: {} },
				],
			},
		],
	};
}

describe("dock zones", () => {
	it("names the edge under the pointer and the rectangle that edge will take", () => {
		expect(ZoneOf(0, 0, 0, 10)).toBe("center");
		expect(ZoneOf(1, 5, 10, 0)).toBe("center");
		expect(ZoneOf(1, 5, 100, 100)).toBe("left");
		expect(ZoneOf(90, 5, 100, 100)).toBe("right");
		expect(ZoneOf(50, 1, 100, 100)).toBe("top");
		expect(ZoneOf(50, 90, 100, 100)).toBe("bottom");
		expect(ZoneOf(50, 50, 100, 100)).toBe("center");
		expect(PreviewShare("left")).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
		expect(PreviewShare("right").x).toBe(0.5);
		expect(PreviewShare("top").h).toBe(0.5);
		expect(PreviewShare("bottom").y).toBe(0.5);
		expect(PreviewShare("center").w).toBe(0.76);
	});
});

describe("PlaceDock", () => {
	it("splits the target pane and lifts a split that has one child left", () => {
		const root = Tree();
		const wrap = PlaceDock(root, "Bottom", "Top", "right", "Dock1");
		expect(wrap?.Props["Axis"]).toBe("horizontal");
		expect(wrap?.Children?.map((child) => child.Name)).toEqual(["Top", "Bottom"]);
		expect(Locate(root, "Side")).toBeNull();
		expect(Locate(root, "Dock1")?.parent.Name).toBe("Root");

		const above = PlaceDock(root, "Left", "Top", "top", "Dock2");
		expect(above?.Props["Axis"]).toBe("vertical");
		expect(above?.Children?.map((child) => child.Name)).toEqual(["Left", "Top"]);

		expect(PlaceDock(root, "Left", "Left", "center", "Dock3")).toBeNull();
		expect(PlaceDock(root, "Missing", "Top", "left", "Dock4")).toBeNull();
		expect(PlaceDock(root, "Dock1", "Bottom", "center", "Dock5")).toBeNull();
	});

	it("drops a child onto its own split when that split then disappears", () => {
		const root = Tree();
		expect(PlaceDock(root, "Top", "Side", "left", "Dock1")).toBeNull();
		expect(Locate(root, "Bottom")?.parent.Name).toBe("Root");
	});

	it("keeps going when the parent has no weights", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal" },
			Children: [
				{ Name: "A", Type: "panel", Props: {} },
				{ Name: "B", Type: "panel", Props: {} },
			],
		};
		expect(PlaceDock(root, "A", "B", "center", "Dock1")?.Children?.map((child) => child.Name)).toEqual(["B", "A"]);
		expect(Locate(root, "A")).not.toBeNull();
		const gone = Tree();
		expect(RemoveDock(gone, "Missing")).toBe(false);
		expect(RemoveDock(gone, "Bottom")).toBe(true);
		expect(Locate(gone, "Top")?.parent.Name).toBe("Root");
	});

	it("collapses splits when parent weights are missing or too short", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal" },
			Children: [
				{
					Name: "Wrap", Type: "split", Props: { Axis: "vertical", Weights: [1, 1] },
					Children: [
						{ Name: "Only", Type: "panel", Props: {} },
						{ Name: "Drop", Type: "panel", Props: {} },
					],
				},
				{ Name: "Side", Type: "panel", Props: {} },
			],
		};
		expect(RemoveDock(root, "Drop")).toBe(true);
		expect(Locate(root, "Wrap")).toBeNull();
		expect(Locate(root, "Only")?.parent.Name).toBe("Root");
	});

	it("leaves a split alone when removing its last panel emptied it", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal" },
			Children: [{
				Name: "Inner", Type: "split", Props: {},
				Children: [{ Name: "Only", Type: "panel", Props: {} }],
			}],
		};
		expect(RemoveDock(root, "Only")).toBe(true);
		expect(Locate(root, "Only")).toBeNull();
	});

	it("ignores collapse on splits that are not exactly one child", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal" },
			Children: [{ Name: "Empty", Type: "split", Props: { Axis: "vertical" } }],
		};
		expect(RemoveDock(root, "Missing")).toBe(false);
		expect(Locate(root, "Empty")).not.toBeNull();
	});

	it("merges weights with defaults when arrays are short", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal", Weights: [1, 2] },
			Children: [
				{
					Name: "Wrap", Type: "split", Props: { Axis: "vertical" },
					Children: [
						{ Name: "Keep", Type: "panel", Props: {} },
						{ Name: "Go", Type: "panel", Props: {} },
					],
				},
				{ Name: "Side", Type: "panel", Props: {} },
			],
		};
		expect(RemoveDock(root, "Go")).toBe(true);
		expect(Locate(root, "Keep")?.parent.Name).toBe("Root");
		expect(Locate(root, "Side")?.parent.Name).toBe("Root");
	});

	it("collapse ignores missing splits and merges default weights", () => {
		const root: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal", Weights: [] },
			Children: [{ Name: "Keep", Type: "panel", Props: {} }],
		};
		const ghost: DockItem = { Name: "Ghost", Type: "split", Props: {}, Children: [{ Name: "Only", Type: "panel", Props: {} }] };
		Collapse(root, ghost);
		Collapse(root, { Name: "Bare", Type: "split", Props: {} });
		const sparse: number[] = [];
		sparse[0] = undefined as unknown as number;
		const fold: DockItem = {
			Name: "Root", Type: "split", Props: { Axis: "horizontal", Weights: sparse },
			Children: [{
				Name: "Wrap", Type: "split", Props: { Axis: "vertical" },
				Children: [{ Name: "Keep", Type: "panel", Props: {} }],
			}],
		};
		Collapse(fold, fold.Children![0]!);
		expect(Locate(fold, "Wrap")).toBeNull();
		expect(Locate(fold, "Keep")?.parent.Name).toBe("Root");
	});
});
