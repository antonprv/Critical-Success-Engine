// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSUiDocument } from "@cse/ui";

/** Keeps an edited tool window open until discarding its changes is confirmed. */
export function GuardToolWindowClose(
	tool: CSUiDocument, name: string, confirmDiscard: () => Promise<boolean>,
): void {
	let dirty = false;
	tool.On(name, "dirty", (value) => { dirty = value === true; });
	tool.Events.On("closing", (event) => {
		if (!dirty) return;
		event.Cancel();
		void confirmDiscard().then((confirmed) => {
			if (confirmed) { dirty = false; tool.Close(); }
		});
	});
}
