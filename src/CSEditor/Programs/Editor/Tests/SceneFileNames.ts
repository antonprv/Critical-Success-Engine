// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FSceneFile,
	SceneFile,
} from "../../../Modules/SceneEdit/Source/SceneDocument";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Opened = Check<Equal<SceneFile, FSceneFile>>;

export type SceneFileNameParity = Opened;
