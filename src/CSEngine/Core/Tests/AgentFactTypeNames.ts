// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FactSnapshot,
	FactValue,
	FFactValue,
	IFactSnapshot,
} from "@cse/ai-facts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Value = Check<Equal<FactValue, FFactValue>>;
type Snapshot = Check<Equal<FactSnapshot, IFactSnapshot>>;

export type AgentFactTypeNameParity = [ Value, Snapshot ];
