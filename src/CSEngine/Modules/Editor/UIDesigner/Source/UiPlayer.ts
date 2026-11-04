// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DialogService, SerializeLayout, UiDocument, UiScriptRegistry, BuiltInWidgets, type UiLayout, type ComponentBundle, type WidgetRegistry } from "@cse/ui";

/** Options for a layout run outside the designer canvas (Play / the embedded player view). */
export interface PlayerDocumentOptions {
	Scripts?: UiScriptRegistry;
	Widgets?: WidgetRegistry;
}

/**
 * Builds a fresh runtime document from a layout snapshot. The designer's live document is never shared:
 * the layout is serialized and parsed again so Play cannot mutate the design tree by reference.
 */
export function BuildPlayerDocument(layout: UiLayout, options: PlayerDocumentOptions = {}): UiDocument {
	const snapshot = JSON.parse(SerializeLayout(layout)) as UiLayout;
	const widgets = options.Widgets ?? BuiltInWidgets;
	return new UiDocument(snapshot, {
		Scripts: options.Scripts,
		Widgets: widgets,
		Dialogs: new DialogService(),
	});
}

/** Payload the desktop host needs to open the embedded player view. */
export interface PlayerLaunch {
	components?: ComponentBundle;
	layout: string;
	theme: unknown;
	bounds: { x: number; y: number; width: number; height: number; };
	/** Identifies a new Play session; geometry updates keep the same run. */
	run?: number;
	/** Logical screen size before the player is fitted to its host. */
	viewport?: { width: number; height: number; };
}

/** Desktop preload: open and close the player WebContentsView (no-op in a plain browser). */
export interface PlayerHostApi {
	OpenPlayer(payload: PlayerLaunch): Promise<void>;
	ClosePlayer(): Promise<void>;
	OnPlayerLayout?(handler: (payload: PlayerLaunch) => void): void;
}
