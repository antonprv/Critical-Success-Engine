// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { PluginTab } from "../../../Modules/Shell/Source/EditorPlugin";

/** Associates the current plugin tab with the plugin that registered it. */
export class CSEditorPluginTab {
	private _entry: { Tab: PluginTab; Owner: string } | null = null;

	public get Current(): PluginTab | null { return this._entry?.Tab ?? null; }

	public Set(tab: PluginTab, owner: string): void {
		this._entry = { Tab: tab, Owner: owner };
	}

	public Matches(id: string): boolean { return this._entry?.Tab.Id === id; }

	public IsPinned(isPinned: (owner: string) => boolean): boolean {
		return this._entry !== null && isPinned(this._entry.Owner);
	}

	public Clear(): void { this._entry = null; }
}

/** @deprecated Use CSEditorPluginTab. */
export { CSEditorPluginTab as EditorPluginTab };
