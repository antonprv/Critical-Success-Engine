// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type StorageModule from
	"../../Modules/Engine/Storage/Source/StorageModule.ts";
import type { CSStorageModule } from
	"../../Modules/Engine/Storage/Source/StorageModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof StorageModule,
	typeof CSStorageModule
>>;

export type StorageModuleTypeNameParity = [Module];
