// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Contract, TContract } from "../Source/Index.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Answer = Check<Equal<Contract<number>, TContract<number>>>;

export type ContractTypeNameParity = [Answer];
