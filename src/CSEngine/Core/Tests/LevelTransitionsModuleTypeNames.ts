// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSLevelTransitionsModule from
	"../../Modules/Engine/LevelTransitions/Source/LevelTransitionsModule.ts";
import type { LevelTransitionsModule } from
	"../../Modules/Engine/LevelTransitions/Source/LevelTransitionsModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof LevelTransitionsModule,
	typeof CSLevelTransitionsModule
>>;

export type LevelTransitionsModuleTypeNameParity = [Module];
