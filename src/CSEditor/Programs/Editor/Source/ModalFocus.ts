// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { nextTick } from "vue";
import type { CSUiDocument } from "@cse/ui";

/** Keep keyboard navigation in the active dialog and restore its invoking control. */
export function FocusModal(dialog: CSUiDocument, name: string, save?: () => void): void {
	const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	const events = new AbortController();
	const top = (): boolean => dialog.Dialogs?.Open.at(-1)?.Document?.Id === dialog.Id;
	const root = (): HTMLElement | null => document.querySelector(`[data-name="${name}"]`);
	const controls = (): HTMLElement[] => [...root()?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex="0"]') ?? []].filter((element) => element.getClientRects().length > 0);
	void nextTick(() => {
		const element = root();
		const modal = element?.querySelector('[role="dialog"]') ?? element;
		modal?.setAttribute("role", "dialog"); modal?.setAttribute("aria-modal", "true"); modal?.setAttribute("aria-label", dialog.Layout.Name);
		controls()[0]?.focus();
	});
	window.addEventListener("keydown", (event) => {
		if (!top()) return;
		if (save && (event.ctrlKey || event.metaKey) && event.code === "KeyS") { event.preventDefault(); event.stopImmediatePropagation(); save(); return; }
		if (event.code !== "Tab") return;
		const items = controls();
		const index = items.indexOf(document.activeElement as HTMLElement);
		if (index === -1 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
			event.preventDefault(); (event.shiftKey ? items.at(-1) : items[0])?.focus();
		}
	}, { capture: true, signal: events.signal });
	dialog.Events.On("closed", () => { events.abort(); void nextTick(() => previous?.isConnected && previous.focus()); });
}
