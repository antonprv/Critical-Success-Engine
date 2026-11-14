// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ParseUiManifest } from "@cse/ui";
import { StartProgram } from "@cse/program";
import { main } from "../Source/Program";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import CodeHost from "../UIComponents/CodeHost.vue";
import DesignerHost from "../UIComponents/DesignerHost.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import BrowserList from "../UIComponents/BrowserList.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import manifestText from "../Content/UI/Ui.manifest.json?raw";
import editorText from "../Content/UI/EditorShell.ui.json?raw";
import "./EditorChrome.css";

const manifest = ParseUiManifest(manifestText);

void StartProgram(document.getElementById("program")!, {
	Name: "Editor",
	Manifest: manifest,
	Documents: { "EditorShell.ui.json": editorText },
	Components: {
		"CodeSurface.vue": { default: CodeSurface },
		"CodeHost.vue": { default: CodeHost },
		"DesignerHost.vue": { default: DesignerHost },
		"GraphList.vue": { default: GraphList },
		"InspectorPane.vue": { default: InspectorPane },
		"BrowserList.vue": { default: BrowserList },
		"DesignPreview.vue": { default: DesignPreview },
		"PluginSurface.vue": { default: PluginSurface },
		"SceneMap.vue": { default: SceneMap },
		"ViewportHost.vue": { default: ViewportHost },
	},
	Main: main,
}).then(() => {
	document.documentElement.dataset["cseReady"] = "1";
}, (error: Error) => {
	console.error(`The editor did not start: ${error.stack ?? error.message}`);
});
