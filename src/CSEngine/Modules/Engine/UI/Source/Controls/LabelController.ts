// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSControlBase, type FControlOptions } from "../Core/ControlBase";

export interface FLabelOptions extends FControlOptions {
	Label?: string;
}

/** A label's live state: scripts change its text (Label) and visibility like any widget's. */
export class CSLabelController extends CSControlBase<Record<string, unknown[]>> {
	public Label: string;

	public constructor(options: FLabelOptions = {}) {
		super(options);
		this.Label = options.Label ?? "";
	}
}

/** @deprecated Use FLabelOptions. */
export type { FLabelOptions as LabelOptions };

export { CSLabelController as LabelController };
