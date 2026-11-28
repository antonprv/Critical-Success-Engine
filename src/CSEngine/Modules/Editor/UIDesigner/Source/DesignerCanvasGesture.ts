// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { UsePointerTracking } from "@cse/ui";
import { ref } from "vue";
import { EDesignerMode, type CSDesignerController, type EDesignerDragHandle } from "./DesignerController";

export function UseCanvasGesture(designer: CSDesignerController, scale: () => number) {
	const track = UsePointerTracking();
	const lift = ref<{ x: number; y: number; w: number; h: number; } | null>(null);

	/** Press: select. Drag: move, or resize from a handle. The whole drag is one undo step. */
	function OnCanvasPointerDown(event: PointerEvent): void {
		if (designer.Mode !== EDesignerMode.Design || event.button !== 0) return;
		const target = event.target as Element;
		// A sash belongs to the split, not to the widget drag.
		if (target.closest(".win-splitter") !== null) return;
		const element = target.closest<HTMLElement>("[data-name]");
		if (!element) return;
		const name = element.dataset["name"]!;
		event.preventDefault(); // the canvas is edited, not selected as text or dragged as images
		designer.Select(name);
		if (name === designer.Layout.Root.Name) return;

		// The widget as the drag found it; DragTo applies the pointer's movement to it according to its anchors.
		const start = { ...designer.Find(name)! };
		const pointer = { X: event.clientX, Y: event.clientY };
		const handle = (target.closest<HTMLElement>("[data-handle]")?.dataset["handle"] ?? "move") as EDesignerDragHandle;
		const box = element.getBoundingClientRect();
		element.classList.add("win-designer__lifting");
		lift.value = { x: event.clientX, y: event.clientY, w: box.width, h: box.height };
		designer.BeginGesture();
		track((move) => {
			lift.value = { x: move.clientX, y: move.clientY, w: box.width, h: box.height };
			designer.DragTo(name, start, (move.clientX - pointer.X) / scale(), (move.clientY - pointer.Y) / scale(), handle);
		}, () => {
			designer.EndGesture();
			element.classList.remove("win-designer__lifting");
			element.classList.add("win-designer__settling");
			lift.value = null;
		});
	}

	return { lift, OnCanvasPointerDown };
}
