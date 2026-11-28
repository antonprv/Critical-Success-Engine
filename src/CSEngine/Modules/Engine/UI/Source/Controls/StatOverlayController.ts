// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase } from "../Core/ControlBase";

/** One line of a stat overlay: a title on the left (may be empty), its values on the right. */
export interface FStatRow {
	Title: string;
	TitleColor: string;
	Cells: { Text: string; Color: string; }[];
}

/** A stat overlay (stat fps, stat unit...): rows, and stat unitgraph's lines of frame times. */
export interface FStatPanel {
	Name: string;
	Rows: FStatRow[];
	Graph?: { Name: string; Color: string; Values: number[]; }[];
}

/** The stat overlays shown now (the developer console's `stat` commands), as the page's console builds them. */
export class CSStatOverlayController extends CSControlBase {
	public Panels: FStatPanel[] = [];

	/** stat unitgraph's target line (ms): the console's t.TargetFrameTimeThreshold. */
	public TargetMs = 1000 / 600;

	public SetPanels( panels: readonly FStatPanel[], targetMs = this.TargetMs ): void {
		this.Panels = [...panels];
		this.TargetMs = targetMs;
	}

	/** The graph of the panel that has one (stat unitgraph), else null. */
	public get Graph(): NonNullable<FStatPanel["Graph"]> | null {
		return this.Panels.find( ( panel ) => panel.Graph )?.Graph ?? null;
	}
}

/** @deprecated Use FStatPanel. */
export type { FStatPanel as StatPanel };

/** @deprecated Use FStatRow. */
export type { FStatRow as StatRow };

export { CSStatOverlayController as StatOverlayController };
