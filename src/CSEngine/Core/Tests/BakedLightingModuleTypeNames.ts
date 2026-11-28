// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSBakedLightingModule from
	"../../Modules/Engine/BakedLighting/Source/BakedLightingModule.ts";
import type { BakedLightingModule } from
	"../../Modules/Engine/BakedLighting/Source/BakedLightingModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof BakedLightingModule,
	typeof CSBakedLightingModule
>>;

export type BakedLightingModuleTypeNameParity = [Module];
