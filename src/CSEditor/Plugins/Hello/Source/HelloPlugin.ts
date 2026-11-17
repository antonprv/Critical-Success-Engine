// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { EditorPlugin, EditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";

const TabId = "hello";

/** Sample plugin: a live project plugin with an independent palette shortcut. */
export const HelloPlugin: EditorPlugin = {
	Id: "Hello",
	Label: "Hello",
	EnabledByDefault: true,
	Version: "1.0.0",
	Author: "Anton Piruev",
	main(host: EditorPluginHost): void {
		host.AddTab({
			Id: TabId,
			Label: "Hello",
			Text: "Hello from the sample editor plugin.",
		});
		host.Status("Hello plugin loaded");
	},
	close(host: EditorPluginHost): void {
		host.RemoveTab(TabId);
		host.Status("Hello plugin unloaded");
	},
};
