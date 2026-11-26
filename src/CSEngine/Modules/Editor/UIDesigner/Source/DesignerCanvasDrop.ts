// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FDesignerAddOptions } from "./DesignerController";

export const WidgetMime = "application/x-win-widget";

/** Resolves a palette drop in logical canvas coordinates or in a widget's default slot. */
export function CanvasDrop(event: DragEvent, scale: number, hasSlots: (name: string) => boolean):
	{ Type: string; Options: FDesignerAddOptions } | undefined {
	const type = event.dataTransfer!.getData(WidgetMime);
	const widget = (event.target as Element).closest<HTMLElement>("[data-name]");
	if (!type || !widget) return undefined;
	const name = widget.dataset["name"]!;
	if (hasSlots(name)) return { Type: type, Options: { Parent: name } };

	const own = widget.querySelector<HTMLElement>(`[data-container="${name}"]`);
	const container = own ?? widget.parentElement!.closest<HTMLElement>("[data-container]")!;
	const rect = container.getBoundingClientRect();
	return {
		Type: type,
		Options: { Parent: container.dataset["container"]!, X: (event.clientX - rect.left) / scale, Y: (event.clientY - rect.top) / scale },
	};
}
