// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type AIFactsModule
	from "../../Modules/Engine/AIFacts/Source/AIFactsModule.ts";
import type { CSAIFactsModule }
	from "../../Modules/Engine/AIFacts/Source/AIFactsModule.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Module = Check<Equal<
	typeof AIFactsModule,
	typeof CSAIFactsModule
>>;

export type AIFactsModuleTypeNameParity = [Module];
