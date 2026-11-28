// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type WorldDataModule
	from "../../Modules/Engine/WorldData/Source/WorldDataModule.ts";
import type { CSWorldDataModule }
	from "../../Modules/Engine/WorldData/Source/WorldDataModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof WorldDataModule,
	typeof CSWorldDataModule
>>;

export type WorldDataModuleTypeNameParity = [Module];
