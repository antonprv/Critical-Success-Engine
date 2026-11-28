// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IEditorPlugin, FPluginTab } from "../../../Modules/Shell/Source/EditorPlugin";

const BuiltInTools = {
	design: { Title: "UI Designer", Name: "DetachedDesigner", Type: "project:DesignerHost" },
	code: { Title: "Code", Name: "DetachedCode", Type: "project:CodeHost" },
};

type FEditorToolRoute =
	| { Kind: "workspace"; Id: string }
	| { Kind: "built-in"; Id: keyof typeof BuiltInTools; Window: (typeof BuiltInTools)[keyof typeof BuiltInTools] }
	| { Kind: "disabled"; Label: string }
	| { Kind: "plugin-tab"; Plugin: IEditorPlugin; Text: string }
	| { Kind: "plugin"; Plugin: IEditorPlugin };

export function ResolveToolRoute(
	id: string,
	catalog: readonly IEditorPlugin[],
	tab: Pick<FPluginTab, "Id" | "Text"> | null,
	workspaceOn: (id: string) => boolean,
	pluginOn: (id: string) => boolean,
	pluginPinned: (id: string) => boolean,
): FEditorToolRoute | undefined {
	if (id === "design" || id === "code") {
		return workspaceOn(id) ? { Kind: "workspace", Id: id } : { Kind: "built-in", Id: id, Window: BuiltInTools[id] };
	}
	const pluginId = id.replace(/^plugin-/, "");
	const plugin = catalog.find((entry) => entry.Id === pluginId);
	if (!plugin) return undefined;
	if (!pluginOn(plugin.Id)) return { Kind: "disabled", Label: plugin.Label };
	if (!tab) return { Kind: "plugin", Plugin: plugin };
	return pluginPinned(plugin.Id)
		? { Kind: "workspace", Id: tab.Id }
		: { Kind: "plugin-tab", Plugin: plugin, Text: tab.Text };
}
