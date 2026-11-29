// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ParseUiManifest } from "@cse/ui";
import { StartProgram } from "@cse/program";
import { main } from "../Source/Program";
import { RequireEditorHost } from "../Source/AuthoringHost";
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
import GameHost from "../UIComponents/GameHost.vue";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import ModuleSelectionPanel from "../UIComponents/ModuleSelectionPanel.vue";
import manifestText from "../Content/UI/Ui.manifest.json?raw";
import editorText from "../Content/UI/EditorShell.ui.json?raw";
import editorPreferencesText from "../Content/UI/EditorPreferences.ui.json?raw";
import projectPreferencesText from "../Content/UI/ProjectPreferences.ui.json?raw";
import toolWindowText from "../Content/UI/ToolWindow.ui.json?raw";
import "./EditorChrome.css";

declare const __CSE_EDITOR_BROWSER_TEST__: boolean;

const manifest = ParseUiManifest(manifestText);

function TrackWorkspaceIndicator(): void {
	const bar = document.querySelector<HTMLElement>('[data-name="WorkspaceButtons"] .win-bar');
	if (!bar) return;
	// The workspace labels have different widths, and the plugin button can be hidden.
	const update = (): void => {
		const active = bar.querySelector(".win-button--default");
		for (const button of bar.querySelectorAll(".win-button")) {
			button.setAttribute("aria-pressed", String(button === active));
		}
		if (!active || !bar.getClientRects().length) return;
		const bounds = bar.getBoundingClientRect();
		const button = active.getBoundingClientRect();
		bar.style.setProperty("--workspace-left", `${button.left - bounds.left}px`);
		bar.style.setProperty("--workspace-top", `${button.top - bounds.top}px`);
		bar.style.setProperty("--workspace-width", `${button.width}px`);
		bar.dataset["indicator"] = "";
	};
	const mutations = new MutationObserver(update);
	mutations.observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
	const sizes = new ResizeObserver(update);
	sizes.observe(bar);
	for (const button of bar.querySelectorAll(".win-button")) sizes.observe(button);
	update();
}

const mount = document.getElementById("program")!;
void Promise.resolve().then(() => {
	RequireEditorHost(window, __CSE_EDITOR_BROWSER_TEST__);
	return StartProgram(mount, {
		Name: "Editor",
		WindowControlsInMenu: true,
		Manifest: manifest,
		Documents: { "EditorShell.ui.json": editorText, "EditorPreferences.ui.json": editorPreferencesText, "ProjectPreferences.ui.json": projectPreferencesText, "ToolWindow.ui.json": toolWindowText },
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
			"GameHost.vue": { default: GameHost },
			"PreferencesTabs.vue": { default: PreferencesTabs },
			"InputMapsPanel.vue": { default: InputMapsPanel },
			"KeymapPanel.vue": { default: KeymapPanel },
			"ProjectPluginsPanel.vue": { default: ProjectPluginsPanel },
			"ModuleSelectionPanel.vue": { default: ModuleSelectionPanel },
		},
		Main: main,
	});
}).then(() => {
	TrackWorkspaceIndicator();
	for (const button of document.querySelectorAll<HTMLButtonElement>('[data-name="ToolBar"] .win-button')) {
		button.title = button.textContent?.trim() ?? "";
	}
	document.documentElement.dataset["cseReady"] = "1";
}, (error: Error) => {
	mount.setAttribute("role", "alert");
	mount.textContent = error.message;
	console.error(`The editor did not start: ${error.stack ?? error.message}`);
});
