// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSDialogService, SerializeLayout, CSUiDocument, CSUiScriptRegistry, BuiltInWidgets, type FUiLayout, type FComponentBundle, type CSWidgetRegistry } from "@cse/ui";

/** Options for a layout run outside the designer canvas (Play / the embedded player view). */
export interface FPlayerDocumentOptions {
	Scripts?: CSUiScriptRegistry;
	Widgets?: CSWidgetRegistry;
}

/**
 * Builds a fresh runtime document from a layout snapshot. The designer's live document is never shared:
 * the layout is serialized and parsed again so Play cannot mutate the design tree by reference.
 */
export function BuildPlayerDocument(layout: FUiLayout, options: FPlayerDocumentOptions = {}): CSUiDocument {
	const snapshot = JSON.parse(SerializeLayout(layout)) as FUiLayout;
	const widgets = options.Widgets ?? BuiltInWidgets;
	return new CSUiDocument(snapshot, {
		Scripts: options.Scripts,
		Widgets: widgets,
		Dialogs: new CSDialogService(),
	});
}

/** Payload the desktop host needs to open the embedded player view. */
export interface FPlayerLaunch {
	components?: FComponentBundle;
	layout: string;
	theme: unknown;
	bounds: { x: number; y: number; width: number; height: number; };
	/** Identifies a new Play session; geometry updates keep the same run. */
	run?: number;
	/** Logical screen size before the player is fitted to its host. */
	viewport?: { width: number; height: number; };
}

/** Fits either player host to the rendered canvas and preserves the logical viewport. */
export function BuildPlayerLaunch(
	stage: Element, frame: Element | null,
	{ components, ...payload }: Omit<FPlayerLaunch, "bounds" | "components"> & { components?: FComponentBundle | undefined },
): FPlayerLaunch {
	const fitted = frame?.getBoundingClientRect();
	const rect = fitted && fitted.width > 0 ? fitted : stage.getBoundingClientRect();
	return {
		...payload,
		...(components ? { components } : {}),
		bounds: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
	};
}

/** Desktop preload: open and close the player WebContentsView (no-op in a plain browser). */
export interface IPlayerHostApi {
	OpenPlayer(payload: FPlayerLaunch): Promise<void>;
	ClosePlayer(): Promise<void>;
	OnPlayerLayout?(handler: (payload: FPlayerLaunch) => void): void;
}

/** @deprecated Use FPlayerLaunch. */
export type { FPlayerLaunch as PlayerLaunch };

/** @deprecated Use FPlayerDocumentOptions. */
export type { FPlayerDocumentOptions as PlayerDocumentOptions };

/** @deprecated Use IPlayerHostApi. */
export type { IPlayerHostApi as PlayerHostApi };
