// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSCompiledMapsModule
	from "../../Modules/Engine/CompiledMaps/Source/CompiledMapsModule.ts";
import type { CompiledMapsModule }
	from "../../Modules/Engine/CompiledMaps/Source/CompiledMapsModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof CompiledMapsModule,
	typeof CSCompiledMapsModule
>>;

export type CompiledMapsModuleTypeNameParity = [Module];
