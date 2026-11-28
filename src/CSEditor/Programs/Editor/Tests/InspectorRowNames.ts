// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FInspectorRow,
	InspectorRow,
} from "../../../Modules/SceneEdit/Source/InspectorRows";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Row = Check<Equal<InspectorRow, FInspectorRow>>;

export type InspectorRowNameParity = Row;
