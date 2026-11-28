// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSUiDocument } from "@cse/ui";
import type { IEditorPlugin, IEditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";

/** Runs a plugin with a host that supplies content for a detached tool window. */
export function OpenDetachedPlugin(
	plugin: IEditorPlugin,
	open: (text: string) => CSUiDocument | null,
	status: (text: string) => void,
): void {
	let content: string | undefined;
	const host: IEditorPluginHost = {
		AddTab: (tab) => { content = tab.Text; },
		RemoveTab: () => undefined,
		Status: status,
	};
	plugin.main(host);
	if (content === undefined) {
		plugin.close(host);
		return;
	}
	const document = open(content);
	if (document) document.Events.On("closed", () => plugin.close(host));
	else plugin.close(host);
}
