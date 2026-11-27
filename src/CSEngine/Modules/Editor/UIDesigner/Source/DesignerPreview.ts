// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ref, shallowRef } from "vue";
import { CSDialogService, SerializeLayout, CSUiDocument, type FUiLayout, type CSUiScriptRegistry, type CSWidgetRegistry } from "@cse/ui";

export function UseDesignerPreview(layout: () => FUiLayout, registry: CSUiScriptRegistry, widgets: CSWidgetRegistry) {
	const preview = shallowRef<CSUiDocument | null>(null);
	const previewDialogs = new CSDialogService();
	const log = ref<string[]>([]);

	function DisposePreview(): void {
		preview.value?.Dispose();
	}

	function UpdatePreview(enabled: boolean): void {
		DisposePreview();
		if (!enabled) {
			preview.value = null;
			log.value = [];
			return;
		}
		const document = new CSUiDocument(JSON.parse(SerializeLayout(layout())) as FUiLayout, { Scripts: registry, Widgets: widgets, Dialogs: previewDialogs });
		log.value = document.MissingScript ? [`Script "${document.MissingScript}" is not registered: previewing without it`] : [];
		document.Events.On("widget-event", (name, event) => log.value.push(`${name}.${event}`));
		document.Events.On("closed", (result) => log.value.push(`closed: ${result}`));
		preview.value = document;
	}

	return { preview, previewDialogs, log, UpdatePreview, DisposePreview };
}
