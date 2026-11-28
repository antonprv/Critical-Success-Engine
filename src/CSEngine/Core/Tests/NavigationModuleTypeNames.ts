// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type NavigationModule
	from "../../Modules/Engine/Navigation/Source/NavigationModule.ts";
import type { CSNavigationModule }
	from "../../Modules/Engine/Navigation/Source/NavigationModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof NavigationModule,
	typeof CSNavigationModule
>>;

export type NavigationModuleTypeNameParity = [Module];
