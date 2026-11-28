// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FTextComponent,
	TextComponent,
} from "../../../Modules/SceneEdit/Source/SceneText";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Component = Check<Equal<TextComponent, FTextComponent>>;

export type TextComponentNameParity = Component;
