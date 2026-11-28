// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FLevelTransition,
	FTransitionEndpoint,
	LevelTransition,
	TransitionEndpoint,
} from "@cse/level-transitions";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Endpoint = Check<Equal<TransitionEndpoint, FTransitionEndpoint>>;
type Link = Check<Equal<LevelTransition, FLevelTransition>>;

export type LevelTransitionTypeNameParity = [ Endpoint, Link ];
