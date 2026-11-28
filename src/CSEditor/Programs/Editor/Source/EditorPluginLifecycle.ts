// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IEditorPlugin, IEditorPluginHost } from "../../../Modules/Shell/Source/EditorPlugin";

/** Tracks attached plugins and applies their lifecycle in catalog order. */
export class CSEditorPluginLifecycle {
	private readonly _loaded = new Set<string>();

	public constructor(
		private readonly _catalog: readonly IEditorPlugin[],
		private readonly _host: (id: string) => IEditorPluginHost,
	) {}

	public Sync(enabled: (id: string) => boolean, beforeClose: (id: string) => void): void {
		for (const plugin of this._catalog) {
			const host = this._host(plugin.Id);
			const on = enabled(plugin.Id);
			const loaded = this._loaded.has(plugin.Id);
			if (on && !loaded) {
				plugin.main(host);
				this._loaded.add(plugin.Id);
			} else if (!on && loaded) {
				beforeClose(plugin.Id);
				plugin.close(host);
				this._loaded.delete(plugin.Id);
			}
		}
	}

	public Dispose(): void {
		for (const plugin of this._catalog) {
			if (this._loaded.has(plugin.Id)) plugin.close(this._host(plugin.Id));
		}
		this._loaded.clear();
	}
}

/** @deprecated Use CSEditorPluginLifecycle. */
export { CSEditorPluginLifecycle as EditorPluginLifecycle };
