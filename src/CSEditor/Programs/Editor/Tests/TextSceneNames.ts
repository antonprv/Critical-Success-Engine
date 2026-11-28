// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FTextScene,
	TextScene,
} from "../../../Modules/SceneEdit/Source/SceneText";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Scene = Check<Equal<TextScene, FTextScene>>;

export type TextSceneNameParity = Scene;
