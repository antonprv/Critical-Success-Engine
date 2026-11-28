// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSWorldRuntimeModule
	from "../../Modules/Engine/WorldRuntime/Source/WorldRuntimeModule.ts";
import type { WorldRuntimeModule }
	from "../../Modules/Engine/WorldRuntime/Source/WorldRuntimeModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof WorldRuntimeModule,
	typeof CSWorldRuntimeModule
>>;

export type WorldRuntimeModuleTypeNameParity = [Module];
