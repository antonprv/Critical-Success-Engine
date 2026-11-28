// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type NavAirModule
	from "../../Modules/Engine/NavAir/Source/NavAirModule.ts";
import type { CSNavAirModule }
	from "../../Modules/Engine/NavAir/Source/NavAirModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof NavAirModule,
	typeof CSNavAirModule
>>;

export type NavAirModuleTypeNameParity = [Module];
