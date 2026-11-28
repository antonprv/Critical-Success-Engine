// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type WorldPartitionModule
	from "../../Modules/Engine/WorldPartition/Source/WorldPartitionModule.ts";
import type { CSWorldPartitionModule }
	from "../../Modules/Engine/WorldPartition/Source/WorldPartitionModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof WorldPartitionModule,
	typeof CSWorldPartitionModule
>>;

export type WorldPartitionModuleTypeNameParity = [Module];
