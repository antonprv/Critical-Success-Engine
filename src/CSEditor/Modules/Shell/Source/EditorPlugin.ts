// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One workspace tab a plugin may add to the shell. */
export interface FPluginTab {
	Id: string;
	Label: string;
	Text: string;
}

/** The shell surface a plugin may call. */
export interface IEditorPluginHost {
	AddTab(tab: FPluginTab): void;
	RemoveTab(id: string): void;
	Status(message: string): void;
}

/** An editor-only plugin. Game builds do not load these modules yet. */
export interface IEditorPlugin {
	Id: string;
	Label: string;
	EnabledByDefault: boolean;
	Version?: string;
	Author?: string;
	main(host: IEditorPluginHost): void;
	close(host: IEditorPluginHost): void;
}

/** @deprecated Use FPluginTab. */
export type { FPluginTab as PluginTab };

/** @deprecated Use IEditorPluginHost. */
export type { IEditorPluginHost as EditorPluginHost };

/** @deprecated Use IEditorPlugin. */
export type { IEditorPlugin as EditorPlugin };
