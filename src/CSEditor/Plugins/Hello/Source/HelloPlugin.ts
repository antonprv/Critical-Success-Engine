// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IEditorPlugin, IEditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";

const TabId = "hello";

/** Sample plugin: a live project plugin with an independent palette shortcut. */
export const HelloPlugin: IEditorPlugin = {
	Id: "Hello",
	Label: "Hello",
	EnabledByDefault: true,
	Version: "1.0.0",
	Author: "Anton Piruev",
	main(host: IEditorPluginHost): void {
		host.AddTab({
			Id: TabId,
			Label: "Hello",
			Text: "Hello from the sample editor plugin.",
		});
		host.Status("Hello plugin loaded");
	},
	close(host: IEditorPluginHost): void {
		host.RemoveTab(TabId);
		host.Status("Hello plugin unloaded");
	},
};
