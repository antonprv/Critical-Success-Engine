// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type CSWorldPersistenceModule from
	"../../Modules/Engine/WorldPersistence/Source/WorldPersistenceModule.ts";
import type { WorldPersistenceModule } from
	"../../Modules/Engine/WorldPersistence/Source/WorldPersistenceModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof WorldPersistenceModule,
	typeof CSWorldPersistenceModule
>>;

export type WorldPersistenceModuleTypeNameParity = [Module];
