// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type MapPhysicsModule
	from "../../Modules/Engine/MapPhysics/Source/MapPhysicsModule.ts";
import type { CSMapPhysicsModule }
	from "../../Modules/Engine/MapPhysics/Source/MapPhysicsModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof MapPhysicsModule,
	typeof CSMapPhysicsModule
>>;

export type MapPhysicsModuleTypeNameParity = [Module];
