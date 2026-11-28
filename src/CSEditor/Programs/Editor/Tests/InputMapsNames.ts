// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	BindingRow,
	IBindingRow,
	IInputDraft,
	InputDraft,
} from "../Source/InputMapsModel";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Draft = Check<Equal<InputDraft, IInputDraft>>;
type Row = Check<Equal<BindingRow, IBindingRow>>;

export type InputMapNameParity = Draft | Row;
