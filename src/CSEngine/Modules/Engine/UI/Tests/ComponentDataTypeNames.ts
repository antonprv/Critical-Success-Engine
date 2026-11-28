// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSelectListItem, SelectListItem } from "../Source/Components/WinSelectList.vue";
import type { ListColumn, TListColumn } from "../Source/Components/WinListView.vue";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Column = Check<Equal<ListColumn<number>, TListColumn<number>>>;
type Item = Check<Equal<SelectListItem, FSelectListItem>>;

export type ComponentDataTypeNameParity = [Column, Item];
