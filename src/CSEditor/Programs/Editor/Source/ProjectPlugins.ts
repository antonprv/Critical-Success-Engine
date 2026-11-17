// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { PreferenceFile } from "./PreferencesData";
export const EditorPluginsPath = "Content/EditorPlugins.json";
export interface ProjectPluginSettings { FileVersion: 1; Enabled: Record<string, boolean>; }
export interface PluginPreference { Id: string; Label: string; Version: string; Author: string; Enabled: boolean; }

export function PluginSettingsFile(): PreferenceFile<ProjectPluginSettings> {
	return new PreferenceFile(EditorPluginsPath, { FileVersion: 1, Enabled: {} }, (text) => {
		const value = JSON.parse(text) as ProjectPluginSettings;
		if (!value || value.FileVersion !== 1 || !value.Enabled || typeof value.Enabled !== "object" || Array.isArray(value.Enabled) || !Object.values(value.Enabled).every((enabled) => typeof enabled === "boolean")) throw new Error("The editor plugin settings are damaged. Repair Content/EditorPlugins.json before changing plugins.");
	});
}
