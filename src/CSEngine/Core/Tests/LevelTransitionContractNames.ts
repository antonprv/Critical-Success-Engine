// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	IPlayerSceneState,
	IPreparedTransition,
	PlayerSceneState,
	PreparedTransition,
} from "@cse/level-transitions";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Prepared = Check<Equal<PreparedTransition, IPreparedTransition>>;
type State = Check<Equal<PlayerSceneState<number>, IPlayerSceneState<number>>>;

export type LevelTransitionContractNameParity = [ Prepared, State ];
