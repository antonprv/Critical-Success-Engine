// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FLayoutPreset,
	LayoutPreset,
} from "../Source/EditorLayoutPresets";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Preset = Check<Equal<LayoutPreset, FLayoutPreset>>;

export type LayoutPresetNameParity = Preset;
