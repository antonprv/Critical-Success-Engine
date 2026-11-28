// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSPreferenceFile } from "./PreferencesData";
export const EditorPluginsPath = "Content/EditorPlugins.json";
export interface FProjectPluginSettings { FileVersion: 1; Enabled: Record<string, boolean>; }
export interface FPluginPreference { Id: string; Label: string; Version: string; Author: string; Enabled: boolean; }

export function PluginSettingsFile(): CSPreferenceFile<FProjectPluginSettings> {
	return new CSPreferenceFile(EditorPluginsPath, { FileVersion: 1, Enabled: {} }, (text) => {
		const value = JSON.parse(text) as FProjectPluginSettings;
		if (!value || value.FileVersion !== 1 || !value.Enabled || typeof value.Enabled !== "object" || Array.isArray(value.Enabled) || !Object.values(value.Enabled).every((enabled) => typeof enabled === "boolean")) throw new Error("The editor plugin settings are damaged. Repair Content/EditorPlugins.json before changing plugins.");
	});
}

/** Owns the enabled flags stored with the current project. */
export class CSProjectPluginState {
	private _settings = PluginSettingsFile();
	private _loaded = false;
	private _loadRevision = 0;

	public constructor(private readonly _catalog: readonly { Id: string; EnabledByDefault: boolean }[]) {}

	public ResetProject(): void {
		this._loadRevision++;
		this._settings = PluginSettingsFile();
		this._loaded = false;
	}

	public IsEnabled(id: string): boolean {
		const plugin = this._catalog.find((entry) => entry.Id === id);
		if (!plugin) return false;
		return this._settings.Value.Enabled[id] ?? plugin.EnabledByDefault;
	}

	public async Load(content: readonly string[]): Promise<boolean> {
		const revision = ++this._loadRevision;
		const settings = PluginSettingsFile();
		try {
			if (content.includes(EditorPluginsPath)) await settings.Load();
		} catch (error) {
			if (revision !== this._loadRevision) return false;
			throw error;
		}
		if (revision !== this._loadRevision) return false;
		this._settings = settings;
		this._loaded = true;
		return true;
	}

	public async SetEnabled(id: string, enabled: boolean): Promise<boolean> {
		if (!this._loaded) throw new Error("Open a project before changing its plugins.");
		if (!this._catalog.some((plugin) => plugin.Id === id) || typeof enabled !== "boolean") {
			throw new Error("That editor plugin is not installed.");
		}
		if (this.IsEnabled(id) === enabled) return false;
		const settings = this._settings;
		const flags = settings.Value.Enabled;
		const previous = flags[id];
		flags[id] = enabled;
		try { await settings.Save(); }
		catch (error) {
			if (settings !== this._settings) return false;
			if (previous === undefined) delete flags[id];
			else flags[id] = previous;
			throw error;
		}
		return settings === this._settings;
	}
}

/** @deprecated Use FProjectPluginSettings. */
export type { FProjectPluginSettings as ProjectPluginSettings };

/** @deprecated Use FPluginPreference. */
export type { FPluginPreference as PluginPreference };

/** @deprecated Use CSProjectPluginState. */
export { CSProjectPluginState as ProjectPluginState };
