// @vitest-environment jsdom
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import type { EAnchorMode as AnchorKind } from "@cse/ui";
import { DesignerController, EDesignerMode } from "../Source/DesignerController";
import { NewLayout, SerializeLayout, EWidgetType } from "@cse/ui";

const names = (designer: DesignerController) => designer.Hierarchy.map((h) => `${"  ".repeat(h.Depth)}${h.Node.Name}`);

describe("DesignerController: building a layout", () => {
	it("starts with an empty canvas; Add places a widget with a unique name, snapped to the grid, and selects it", () => {
		const designer = new DesignerController();
		expect(names(designer)).toEqual(["Root"]);
		const change = vi.fn();
		designer.Events.On("change", change);

		const a = designer.Add(EWidgetType.Button, { X: 13, Y: 21 });
		const b = designer.Add(EWidgetType.Button);
		expect([a.Name, a.X, a.Y]).toEqual(["Button1", 16, 24]);
		expect([b.Name, b.X, b.Y]).toEqual(["Button2", 16, 16]);
		expect(designer.SelectedName).toBe("Button2");
		expect(designer.Dirty).toBe(true);
		expect(change).toHaveBeenCalledTimes(2);
	});

	it("new widgets go into: the given container, else the selected container, else the selected widget's container, else the canvas", () => {
		const designer = new DesignerController();
		const window = designer.Add(EWidgetType.Window);
		designer.Add(EWidgetType.Label); // the window is selected: inside it
		designer.Add(EWidgetType.Label); // a label is selected: next to it, in the window
		const group = designer.Add(EWidgetType.GroupBox, { Parent: "Root" });
		designer.Add(EWidgetType.CheckBox, { Parent: window.Name });
		designer.Add(EWidgetType.Button, { Parent: "Label1" }); // not a container: falls back to the selected rules
		designer.Select(null);
		designer.Add(EWidgetType.Image);
		// CheckBox1 (in the window) was selected when Button1 was added: it lands next to it.
		expect(names(designer)).toEqual(["Root", "  Window1", "    Label1", "    Label2", "    CheckBox1", "    Button1", "  GroupBox1", "  Image1"]);
		expect(group.Name).toBe("GroupBox1");
	});

	it("Select, Find and ParentOf; selecting an unknown name changes nothing", () => {
		const designer = new DesignerController();
		const label = designer.Add(EWidgetType.Label);
		const selection = vi.fn();
		designer.Events.On("selection-change", selection);
		designer.Select("Nope");
		designer.Select("Root");
		designer.Select("Root");
		expect(designer.Selected?.Name).toBe("Root");
		expect(designer.Find(label.Name)).toBe(label);
		expect(designer.ParentOf(label.Name)?.Name).toBe("Root");
		expect(designer.ParentOf("Root")).toBeNull();
		expect(selection.mock.calls).toEqual([["Root"]]);
		designer.Select(null);
		expect(designer.Selected).toBeNull();
	});

	it("Delete removes a widget (not the canvas) and selects its parent", () => {
		const designer = new DesignerController();
		const window = designer.Add(EWidgetType.Window);
		designer.Add(EWidgetType.Button);
		designer.Delete();
		expect(names(designer)).toEqual(["Root", "  Window1"]);
		expect(designer.SelectedName).toBe(window.Name);
		designer.Delete("Root");
		designer.Delete("Nope");
		expect(names(designer)).toEqual(["Root", "  Window1"]);
		designer.Select(null);
		designer.Delete();
		expect(names(designer)).toEqual(["Root", "  Window1"]);
	});

	it("Duplicate copies a widget with its children under new names, a grid step down and right", () => {
		const designer = new DesignerController();
		const group = designer.Add(EWidgetType.GroupBox, { X: 40, Y: 40 });
		designer.Add(EWidgetType.Button);
		designer.Select(group.Name);
		const copy = designer.Duplicate()!;
		expect([copy.Name, copy.X, copy.Y]).toEqual(["GroupBox2", 48, 48]);
		expect(names(designer)).toEqual(["Root", "  GroupBox1", "    Button1", "  GroupBox2", "    Button2"]);
		expect(designer.Duplicate("Root")).toBeNull();
		designer.Select(null);
		expect(designer.Duplicate()).toBeNull();
	});
});

describe("DesignerController: moving and sizing", () => {
	it("MoveTo / ResizeTo snap to the grid, keep inside the parent's origin and above a minimum size", () => {
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button);
		designer.MoveTo(button.Name, 37, -20);
		designer.ResizeTo(button.Name, 101, 3);
		expect([button.X, button.Y, button.Width, button.Height]).toEqual([40, 0, 104, 8]);
		designer.Snap = false;
		designer.MoveTo(button.Name, 37.4, 21.6);
		designer.ResizeTo(button.Name, 2, 2);
		expect([button.X, button.Y, button.Width, button.Height]).toEqual([37, 22, 8, 8]);
		designer.MoveTo("Nope", 1, 1);
		designer.ResizeTo("Nope", 1, 1);
		designer.MoveTo("Root", 50, 50);
		expect(designer.Layout.Root.X).toBe(0);
	});

	it("a drag is one undo step: BeginGesture records once, the moves in between don't", () => {
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button);
		designer.BeginGesture();
		for (let i = 1; i <= 5; i++) designer.MoveTo(button.Name, 16 + i * 8, 16);
		designer.EndGesture();
		expect(button.X).toBe(56);
		designer.Undo();
		expect(designer.Find("Button1")!.X).toBe(16);
		designer.Undo();
		expect(designer.Find("Button1")).toBeUndefined();
	});

	it("arrow keys nudge the selection by a pixel, by a grid step with Shift", () => {
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button, { X: 16, Y: 16 });
		designer.Snap = false;
		designer.KeyDown("ArrowRight");
		designer.KeyDown("ArrowDown", { Shift: true });
		designer.KeyDown("ArrowLeft");
		designer.KeyDown("ArrowUp");
		expect([button.X, button.Y]).toEqual([16, 23]);
	});

	it("BringForward / SendBackward change the drawing order among siblings", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Label, { Parent: "Root" });
		designer.Add(EWidgetType.Image, { Parent: "Root" });
		designer.Add(EWidgetType.Button, { Parent: "Root" });
		designer.SendBackward("Button1");
		designer.SendBackward("Button1");
		designer.SendBackward("Button1"); // already at the back
		expect(names(designer)).toEqual(["Root", "  Button1", "  Label1", "  Image1"]);
		designer.BringForward("Button1");
		designer.BringForward("Image1"); // already at the front
		designer.BringForward("Root");
		expect(names(designer)).toEqual(["Root", "  Label1", "  Button1", "  Image1"]);
	});

	it("Reparent moves a widget into another container, but never into itself, its own children or a non-container", () => {
		const designer = new DesignerController();
		const window = designer.Add(EWidgetType.Window, { Parent: "Root" });
		designer.Add(EWidgetType.GroupBox, { Parent: window.Name });
		designer.Add(EWidgetType.Button, { Parent: "Root" });
		expect(designer.Reparent("Button1", "GroupBox1")).toBe(true);
		expect(designer.Reparent("Window1", "GroupBox1")).toBe(false);
		expect(designer.Reparent("Window1", "Window1")).toBe(false);
		expect(designer.Reparent("GroupBox1", "Button1")).toBe(false);
		expect(designer.Reparent("Root", "Window1")).toBe(false);
		expect(designer.Reparent("Nope", "Root")).toBe(false);
		expect(names(designer)).toEqual(["Root", "  Window1", "    GroupBox1", "      Button1"]);
	});
});

describe("DesignerController: properties", () => {
	it("Rename accepts unique identifiers only (scripts use the names)", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		designer.Add(EWidgetType.Label);
		expect(designer.Rename("Button1", "PlayButton")).toBe(true);
		expect(designer.Rename("PlayButton", "Label1")).toBe(false);
		expect(designer.Rename("PlayButton", "2fast")).toBe(false);
		expect(designer.Rename("PlayButton", "has space")).toBe(false);
		expect(designer.Rename("PlayButton", "PlayButton")).toBe(true);
		expect(designer.Rename("Nope", "X")).toBe(false);
		expect(designer.SelectedName).toBe("Label1");
		designer.Select("PlayButton");
		designer.Rename("PlayButton", "Go");
		expect(designer.SelectedName).toBe("Go");
	});

	it("SetProp checks the property exists and has the right kind of value", () => {
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button);
		expect(designer.SetProp(button.Name, "Text", "Play")).toBe(true);
		expect(designer.SetProp(button.Name, "Enabled", false)).toBe(true);
		expect(designer.SetProp(button.Name, "Enabled", "no")).toBe(false);
		expect(designer.SetProp(designer.Add(EWidgetType.Spinner, { Parent: "Root" }).Name, "Max", Number.NaN)).toBe(false); // not a usable number
		expect(designer.SetProp(button.Name, "Color", "red")).toBe(false);
		expect(designer.SetProp("Nope", "Text", "x")).toBe(false);
		expect(button.Props).toMatchObject({ Text: "Play", Enabled: false });
	});

	it("layout name and script are part of the layout", () => {
		const designer = new DesignerController();
		designer.SetLayoutName("Main menu");
		designer.SetScript("MainMenu");
		expect(designer.Layout).toMatchObject({ Name: "Main menu", Script: "MainMenu" });
	});
});

describe("DesignerController: files, undo, modes", () => {
	it("Export writes the layout and clears Dirty; Import replaces it, or reports why it can't", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		const text = designer.Export();
		expect(designer.Dirty).toBe(false);
		expect(text).toBe(SerializeLayout(designer.Layout));

		const other = new DesignerController();
		expect(other.Import(text)).toBeNull();
		expect(names(other)).toEqual(["Root", "  Button1"]);
		expect(other.Dirty).toBe(false);
		expect(other.Import("garbage")).toMatch(/Not a UI layout/);
		expect(names(other)).toEqual(["Root", "  Button1"]);
	});

	it("New and Load start over: no selection, no history", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		designer.New("Settings");
		expect([designer.Layout.Name, designer.SelectedName, designer.CanUndo, designer.Dirty]).toEqual(["Settings", null, false, false]);
		const layout = NewLayout("HUD");
		designer.Load(layout);
		expect(designer.Layout).not.toBe(layout); // a copy: editing doesn't touch the caller's object
		expect(designer.Layout.Name).toBe("HUD");
		expect(new DesignerController(layout).Layout.Name).toBe("HUD");
		designer.New();
		expect(designer.Layout.Name).toBe("Untitled");
	});

	it("Undo / Redo walk the history and keep the selection when the widget still exists; a new change clears Redo", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		designer.SetProp("Button1", "Text", "Go");
		designer.Undo();
		expect(designer.Find("Button1")!.Props["Text"]).toBe("Button");
		expect(designer.SelectedName).toBe("Button1");
		expect(designer.CanRedo).toBe(true);
		designer.Redo();
		expect(designer.Find("Button1")!.Props["Text"]).toBe("Go");
		designer.Undo();
		designer.Undo();
		expect(designer.SelectedName).toBeNull();
		designer.Undo(); // nothing left
		designer.Redo();
		designer.Add(EWidgetType.Label);
		expect(designer.CanRedo).toBe(false);
		designer.Redo();
		expect(names(designer)).toEqual(["Root", "  Button1", "  Label1"]);
	});

	it("keeps at most 100 undo steps", () => {
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button);
		for (let i = 0; i < 150; i++) designer.MoveTo(button.Name, i * 8, 0);
		let steps = 0;
		while (designer.CanUndo) {
			designer.Undo();
			steps++;
		}
		expect(steps).toBe(100);
	});

	it("keyboard: Delete, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, Ctrl+D, Escape selects the parent", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Window);
		designer.Add(EWidgetType.Button);
		designer.KeyDown("KeyD", { Ctrl: true });
		expect(designer.SelectedName).toBe("Button2");
		designer.KeyDown("Delete");
		designer.KeyDown("KeyZ", { Ctrl: true });
		expect(designer.Find("Button2")).toBeDefined();
		designer.KeyDown("KeyY", { Ctrl: true });
		expect(designer.Find("Button2")).toBeUndefined();
		designer.KeyDown("KeyZ", { Ctrl: true });
		designer.KeyDown("KeyZ", { Ctrl: true, Shift: true });
		expect(designer.Find("Button2")).toBeUndefined();
		designer.Select("Button1");
		designer.KeyDown("Escape");
		expect(designer.SelectedName).toBe("Window1");
		designer.KeyDown("KeyQ");
		designer.Select(null);
		designer.KeyDown("ArrowLeft");
		designer.KeyDown("Escape");
		expect(designer.SelectedName).toBeNull();
	});

	it("Preview / Design mode switch, reported once per change; keys are ignored while previewing", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		const modes: EDesignerMode[] = [];
		designer.Events.On("mode-change", (mode) => modes.push(mode));
		designer.SetMode(EDesignerMode.Preview);
		designer.SetMode(EDesignerMode.Preview);
		designer.KeyDown("Delete");
		expect(designer.Find("Button1")).toBeDefined();
		designer.SetMode(EDesignerMode.Simulate);
		designer.KeyDown("Delete");
		expect(designer.Find("Button1")).toBeDefined();
		designer.SetMode(EDesignerMode.Design);
		expect(modes).toEqual([EDesignerMode.Preview, EDesignerMode.Simulate, EDesignerMode.Design]);
	});
});

describe("DesignerController: edge keys", () => {
	it("Ctrl with another key does nothing; Escape on the canvas clears the selection; Mode starts in Design", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		designer.KeyDown("KeyQ", { Ctrl: true });
		expect(designer.Find("Button1")).toBeDefined();
		designer.Select("Root");
		designer.KeyDown("Escape");
		expect(designer.SelectedName).toBeNull();
		expect(designer.Mode).toBe(EDesignerMode.Design);
	});
});

describe("DesignerController: edit sessions", () => {
	it("everything changed between BeginEdit and EndEdit is one undo step; a session with no change adds none", () => {
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		designer.BeginEdit();
		designer.EndEdit();
		designer.BeginEdit();
		designer.SetProp("Button1", "Text", "P");
		designer.SetProp("Button1", "Text", "Pl");
		designer.SetProp("Button1", "Text", "Play");
		designer.EndEdit();
		designer.Undo();
		expect(designer.Find("Button1")!.Props["Text"]).toBe("Button");
		designer.Undo();
		expect(designer.Find("Button1")).toBeUndefined();
		expect(designer.CanUndo).toBe(false);
	});
});

describe("DesignerController: anchors", () => {
	it("SetAnchors re-anchors in place (one undo step); unknown names are ignored", async () => {
		const { EAnchorMode, NodeRect } = await import("@cse/ui");
		const designer = new DesignerController();
		const button = designer.Add(EWidgetType.Button, { X: 16, Y: 16 });
		const before = NodeRect(button, 800, 500);
		designer.SetAnchors(button.Name, EAnchorMode.End, EAnchorMode.Stretch, 800, 500);
		const after = designer.Find(button.Name)!;
		expect([after.AnchorX, after.AnchorY]).toEqual([EAnchorMode.End, EAnchorMode.Stretch]);
		expect(NodeRect(after, 800, 500)).toEqual(before);
		designer.SetAnchors("Nope", EAnchorMode.End, EAnchorMode.End, 1, 1);
		designer.Undo();
		expect(designer.Find(button.Name)!.AnchorX).toBeUndefined();
	});

	it("DragTo moves and resizes by the pointer's movement, whatever the anchors, snapped to the grid", async () => {
		const { EAnchorMode } = await import("@cse/ui");
		const designer = new DesignerController();
		const Make = (anchorX: AnchorKind, anchorY: AnchorKind) => {
			const node = designer.Add(EWidgetType.Button, { Parent: "Root" });
			Object.assign(node, { X: 40, Y: 40, Width: 80, Height: 24, AnchorX: anchorX, AnchorY: anchorY, Right: 40, Bottom: 40 });
			return node;
		};
		const cases: [AnchorKind, string, number, number, Partial<Record<string, number>>][] = [
			[EAnchorMode.Start, "move", 17, 9, { X: 56, Y: 48 }],
			[EAnchorMode.End, "move", 17, 9, { X: 24, Y: 32 }],
			[EAnchorMode.Center, "move", 17, 9, { X: 56, Y: 48 }],
			[EAnchorMode.Stretch, "move", 17, 9, { X: 56, Right: 24, Y: 48, Bottom: 32 }],
			[EAnchorMode.Start, "corner", 15, 7, { Width: 96, Height: 32 }],
			[EAnchorMode.End, "corner", 15, 7, { X: 24, Width: 96, Y: 32, Height: 32 }],
			[EAnchorMode.Center, "corner", 16, 16, { X: 48, Width: 96, Y: 48, Height: 40 }], // the centre moves by half
			[EAnchorMode.Stretch, "corner", 15, 7, { Right: 24, Bottom: 32 }],
			[EAnchorMode.Start, "right", 15, 99, { Width: 96, Height: 24 }],
			[EAnchorMode.Start, "bottom", 99, 7, { Width: 80, Height: 32 }],
		];
		for (const [mode, handle, dx, dy, expected] of cases) {
			const node = Make(mode, mode);
			const start = { ...node };
			designer.DragTo(node.Name, start, dx, dy, handle as never);
			expect(designer.Find(node.Name), `${mode} ${handle}`).toMatchObject(expected);
		}
		const tiny = Make(EAnchorMode.Start, EAnchorMode.Start);
		designer.DragTo(tiny.Name, { ...tiny }, -500, -500, "corner" as never);
		expect([designer.Find(tiny.Name)!.Width, designer.Find(tiny.Name)!.Height]).toEqual([8, 8]); // never below the grid
		designer.DragTo("Nope", { ...tiny }, 1, 1, "move" as never);
		designer.DragTo("Root", { ...designer.Layout.Root }, 50, 50, "move" as never);
		expect(designer.Layout.Root.X).toBe(0);
	});
});

describe("DesignerController: anchor edges", () => {
	it("dragging a stretched widget without far margins starts them from the edge; SetFarMargin ignores unknown names", async () => {
		const { EAnchorMode } = await import("@cse/ui");
		const designer = new DesignerController();
		const node = designer.Add(EWidgetType.Button, { X: 16, Y: 16 });
		Object.assign(node, { AnchorX: EAnchorMode.Stretch, AnchorY: EAnchorMode.Stretch });
		designer.DragTo(node.Name, { ...node }, 16, 8, "move");
		expect([designer.Find(node.Name)!.Right, designer.Find(node.Name)!.Bottom]).toEqual([-16, -8]);
		designer.SetFarMargin("Nope", "Right", 4);
		designer.SetFarMargin(node.Name, "Bottom", 13);
		expect(designer.Find(node.Name)!.Bottom).toBe(16);
	});
});

describe("DesignerController: dragging changes only what it moves", () => {
	it("a move keeps an off-grid size; a resize keeps an off-grid position", () => {
		const designer = new DesignerController();
		const node = designer.Add(EWidgetType.Button);
		Object.assign(node, { X: 37, Y: 21, Width: 75, Height: 23 });
		designer.DragTo(node.Name, { ...node }, 16, 8, "move");
		expect([node.Width, node.Height]).toEqual([75, 23]);
		expect([node.X, node.Y]).toEqual([56, 32]);
		Object.assign(node, { X: 37, Y: 21 });
		designer.DragTo(node.Name, { ...node }, 16, 8, "corner");
		expect([node.X, node.Y, node.Width, node.Height]).toEqual([37, 21, 88, 32]);
	});
});

describe("DesignerController: node graph", () => {
	it("adds event and action nodes with unique ids, moves them and sets their params, all undoable", async () => {
		const { ActionType, GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.Add(EWidgetType.Button);
		const event = designer.AddGraphNode(GraphNodeKind.Event, "click", 10, 20, { Widget: "Button1" });
		const action = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Hide, 300, 20, { Widget: "Button1" });
		expect([event.Id, action.Id]).toEqual(["n1", "n2"]);
		expect(designer.Layout.Graph!.Nodes).toHaveLength(2);
		designer.MoveGraphNode("n2", 333, 41);
		designer.SetGraphParam("n2", "Widget", "Other");
		expect(designer.Layout.Graph!.Nodes[1]).toMatchObject({ X: 336, Y: 40, Params: { Widget: "Other" } });
		designer.MoveGraphNode("ghost", 1, 1);
		designer.SetGraphParam("ghost", "Widget", "x");
		designer.Undo();
		expect(designer.Layout.Graph!.Nodes[1]!.Params["Widget"]).toBe("Button1");
		expect(designer.AddGraphNode(GraphNodeKind.Action, ActionType.Show, 0, 0, {}).Id).toBe("n3");
	});

	it("connects an event or an action to an action, refusing loops onto itself, links into events, duplicates and unknown ids", async () => {
		const { ActionType, GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		const e = designer.AddGraphNode(GraphNodeKind.Event, "click", 0, 0, {});
		const a = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Show, 0, 0, {});
		const b = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Hide, 0, 0, {});
		expect(designer.Connect(e.Id, a.Id)).toBe(true);
		expect(designer.Connect(a.Id, b.Id)).toBe(true);
		expect(designer.Connect(a.Id, b.Id)).toBe(false);
		expect(designer.Connect(a.Id, a.Id)).toBe(false);
		expect(designer.Connect(a.Id, e.Id)).toBe(false);
		expect(designer.Connect("ghost", a.Id)).toBe(false);
		expect(designer.Connect(e.Id, "ghost")).toBe(false);
		designer.Disconnect(a.Id, b.Id);
		designer.Disconnect(a.Id, b.Id);
		expect(designer.Layout.Graph!.Links).toEqual([{ From: e.Id, To: a.Id }]);
		designer.DeleteGraphNode(a.Id);
		designer.DeleteGraphNode("ghost");
		expect(designer.Layout.Graph).toEqual({ Nodes: [e, b], Links: [] });
	});

	it("groups nodes behind one node with outputs, and rewires links that cross the boundary", async () => {
		const { ActionType, GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		const outside = designer.AddGraphNode(GraphNodeKind.Event, "click", 0, 0, {});
		const inside = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Show, 40, 0, {});
		const also = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Hide, 80, 0, {});
		const after = designer.AddGraphNode(GraphNodeKind.Action, ActionType.Show, 120, 0, {});
		designer.Connect(outside.Id, inside.Id);
		designer.Connect(inside.Id, also.Id);
		designer.Connect(inside.Id, after.Id);
		expect(designer.GroupNodes([], 0, 0)).toBeNull();
		expect(designer.GroupNodes(["missing"], 0, 0)).toBeNull();
		const group = designer.GroupNodes([inside.Id, also.Id], 16, 24)!;
		expect(group.Params["Members"]).toBe(`${inside.Id},${also.Id}`);
		expect(designer.Layout.Graph!.Links).toEqual(expect.arrayContaining([
			{ From: outside.Id, To: group.Id },
			{ From: inside.Id, To: also.Id },
			expect.objectContaining({ From: group.Id, To: after.Id, Pin: "Then" }),
		]));
		expect(designer.Connect(group.Id, after.Id, "Then")).toBe(false);
		expect(designer.Connect(group.Id, after.Id, "Else")).toBe(true);
		expect(designer.GroupNodes([group.Id], 0, 0)).toBeNull();
		expect(designer.AddGroupOutput("missing")).toBeNull();
		expect(designer.AddGroupOutput(inside.Id)).toBeNull();
		designer.SetGraphParam(group.Id, "Outputs", "Out 2");
		expect(designer.AddGroupOutput(group.Id)!.Type).toBe("Out 3");
		const empty = designer.CreateGroup(3, 5);
		expect(empty).toMatchObject({ Kind: GraphNodeKind.Group, X: 0, Y: 8 });
		designer.DeleteGraphNode(inside.Id);
		expect(group.Params["Members"]).toBe(also.Id);
		designer.DeleteGraphNode(group.Id);
		expect(designer.Layout.Graph!.Nodes.some((node) => node.Kind === GraphNodeKind.Output && node.Params["Group"] === group.Id)).toBe(false);
		expect(designer.Layout.Graph!.Nodes.some((node) => node.Id === empty.Id)).toBe(true);
	});

	it("renaming a widget renames it in the graph too", async () => {
		const { ActionType, GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.Add(EWidgetType.CheckBox);
		designer.AddGraphNode(GraphNodeKind.Event, "change", 0, 0, { Widget: "CheckBox1" });
		designer.AddGraphNode(GraphNodeKind.Action, ActionType.EnabledFollowsCheck, 0, 0, { Widget: "Other", Check: "CheckBox1" });
		designer.Rename("CheckBox1", "Offline");
		expect(designer.Layout.Graph!.Nodes.map((n) => n.Params)).toEqual([{ Widget: "Offline" }, { Widget: "Other", Check: "Offline" }]);
		const plain = new DesignerController();
		plain.Add(EWidgetType.Button);
		expect(plain.Rename("Button1", "Go")).toBe(true); // no graph: nothing else to rename
		expect(plain.Layout.Graph).toBeUndefined();
	});
});

describe("DesignerController: graph edges", () => {
	it("graph operations on a layout without a graph, or on unknown nodes, change nothing", async () => {
		const designer = new DesignerController();
		designer.Disconnect("a", "b");
		designer.SetGraphNodeType("ghost", "click");
		expect(designer.Layout.Graph).toBeUndefined();
		expect(designer.CanUndo).toBe(false);
	});

	it("changes a node's type and removes a param when the value is undefined, both undoable", async () => {
		const { GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		const event = designer.AddGraphNode(GraphNodeKind.Event, "click", 0, 0, { Widget: "Button1" });
		designer.SetGraphNodeType(event.Id, "change");
		expect(event.Type).toBe("change");
		designer.SetGraphParam(event.Id, "Widget", undefined);
		expect(event.Params).not.toHaveProperty("Widget");
		designer.Undo();
		expect(designer.Layout.Graph!.Nodes[0]).toMatchObject({ Type: "change", Params: { Widget: "Button1" } });
		designer.Undo();
		expect(designer.Layout.Graph!.Nodes[0]!.Type).toBe("click");
	});
});

describe("DesignerController: graph variables", () => {
	it("adds variables with free names, changes their kind (the default follows), default and widget; all undoable", async () => {
		const { VariableKind } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.Add(EWidgetType.Slider);
		expect(designer.AddGraphVariable().Name).toBe("Variable1");
		expect(designer.AddGraphVariable(VariableKind.Text).Name).toBe("Variable2");
		expect(designer.Layout.Graph!.Variables).toEqual([
			{ Name: "Variable1", Kind: VariableKind.Number, Default: 0 }, { Name: "Variable2", Kind: VariableKind.Text, Default: "" },
		]);
		designer.SetGraphVariable("Variable2", { Default: "12" });
		designer.SetGraphVariable("Variable2", { Kind: VariableKind.Number });
		expect(designer.Layout.Graph!.Variables![1]).toEqual({ Name: "Variable2", Kind: VariableKind.Number, Default: 12 });
		designer.SetGraphVariable("Variable2", { Default: "abc" });
		expect(designer.Layout.Graph!.Variables![1]!.Default).toBe(0);
		designer.SetGraphVariable("Variable1", { Widget: "Slider1" });
		expect(designer.Layout.Graph!.Variables![0]!.Widget).toBe("Slider1");
		designer.SetGraphVariable("Variable1", { Widget: "" });
		expect(designer.Layout.Graph!.Variables![0]).not.toHaveProperty("Widget");
		designer.SetGraphVariable("ghost", { Default: 1 });
		designer.Undo();
		expect(designer.Layout.Graph!.Variables![0]!.Widget).toBe("Slider1");
	});

	it("renames a variable everywhere the graph uses it ({Name} in texts too), refusing bad and taken names; deletes it", async () => {
		const { ActionType, GraphNodeKind, VariableEvent } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.Add(EWidgetType.Label);
		const score = designer.AddGraphVariable().Name;
		const other = designer.AddGraphVariable().Name;
		designer.AddGraphNode(GraphNodeKind.Event, VariableEvent, 0, 0, { Variable: score, Compare: ">", Value: "{Variable2}" });
		designer.AddGraphNode(GraphNodeKind.Action, ActionType.SetText, 0, 0, { Widget: "Label1", Text: "Score: {Variable1}, {Variable10}" });
		expect(designer.RenameGraphVariable(score, "Score")).toBe(true);
		expect(designer.RenameGraphVariable(other, "Score")).toBe(false);
		expect(designer.RenameGraphVariable(other, "2 bad")).toBe(false);
		expect(designer.RenameGraphVariable("ghost", "Ghost")).toBe(false);
		expect(designer.RenameGraphVariable("Score", "Score")).toBe(true);
		expect(designer.Layout.Graph!.Nodes.map((n) => n.Params)).toEqual([
			{ Variable: "Score", Compare: ">", Value: "{Variable2}" }, { Widget: "Label1", Text: "Score: {Score}, {Variable10}" },
		]);
		designer.DeleteGraphVariable(other);
		designer.DeleteGraphVariable("ghost");
		expect(designer.Layout.Graph!.Variables!.map((v) => v.Name)).toEqual(["Score"]);
	});

	it("renaming a widget renames it where a variable follows it, but not a variable of the same name", async () => {
		const { GraphNodeKind, VariableEvent } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.Add(EWidgetType.Slider);
		designer.AddGraphVariable();
		designer.RenameGraphVariable("Variable1", "Slider1");
		designer.SetGraphVariable("Slider1", { Widget: "Slider1" });
		designer.AddGraphNode(GraphNodeKind.Event, VariableEvent, 0, 0, { Variable: "Slider1" });
		designer.Rename("Slider1", "Volume");
		expect(designer.Layout.Graph!.Variables![0]).toMatchObject({ Name: "Slider1", Widget: "Volume" });
		expect(designer.Layout.Graph!.Nodes[0]!.Params).toEqual({ Variable: "Slider1" });
	});
});

describe("DesignerController: graph variables, the edges", () => {
	it("renaming a variable leaves params that aren't text alone; deleting from a layout without variables does nothing", async () => {
		const { ActionType, GraphNodeKind } = await import("@cse/ui");
		const designer = new DesignerController();
		designer.DeleteGraphVariable("ghost");
		expect(designer.CanUndo).toBe(false);
		designer.Add(EWidgetType.CheckBox);
		designer.AddGraphNode(GraphNodeKind.Action, ActionType.EnabledFollowsCheck, 0, 0, { Widget: "CheckBox1", Check: "CheckBox1", Invert: true });
		designer.Rename("CheckBox1", "Box"); // a graph without variables
		designer.AddGraphVariable();
		designer.RenameGraphVariable("Variable1", "Lives");
		designer.Rename("Box", "Toggle"); // a variable that follows no widget stays as it is
		expect(designer.Layout.Graph!.Variables![0]).toEqual({ Name: "Lives", Kind: "number", Default: 0 });
		expect(designer.Layout.Graph!.Nodes[0]!.Params).toEqual({ Widget: "Toggle", Check: "Toggle", Invert: true });
	});
});

