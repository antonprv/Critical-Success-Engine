// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FKeyBinding,
	KeyBinding,
} from "../Source/EditorKeymap";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Binding = Check<Equal<KeyBinding, FKeyBinding>>;

export type KeyBindingNameParity = Binding;
