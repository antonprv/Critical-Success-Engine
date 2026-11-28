// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type AIExecutionModule
	from "../../Modules/Engine/AIExecution/Source/AIExecutionModule.ts";
import type { CSAIExecutionModule }
	from "../../Modules/Engine/AIExecution/Source/AIExecutionModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof AIExecutionModule,
	typeof CSAIExecutionModule
>>;

export type AIExecutionModuleTypeNameParity = [Module];
