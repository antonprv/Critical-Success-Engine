// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type PhysicsModule from "../Source/Modules/Physics/PhysicsModule";
import type { CSPhysicsModule } from "../Source/Modules/Physics/PhysicsModule";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof PhysicsModule,
	typeof CSPhysicsModule
>>;

export type PhysicsModuleTypeNameParity = [Module];
