// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { EditorPlugin, EditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";

const TabId = "hello";

/** Sample plugin: one Hello tab. Toggle Editor.Plugins.Hello without editing the shell. */
export const HelloPlugin: EditorPlugin = {
	Id: "Hello",
	Label: "Hello",
	EnabledByDefault: true,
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
