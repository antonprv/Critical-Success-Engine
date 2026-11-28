// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSSaveModule from
	"../../Modules/Engine/Save/Source/SaveModule.ts";
import type { SaveModule } from
	"../../Modules/Engine/Save/Source/SaveModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof SaveModule,
	typeof CSSaveModule
>>;

export type SaveModuleTypeNameParity = [Module];
