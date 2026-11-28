// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FSavePieceOptions,
	FSaveSummary,
	SavePieceOptions,
	SaveSummary,
} from "@cse/save";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Options = Check<Equal<SavePieceOptions, FSavePieceOptions>>;
type Summary = Check<Equal<SaveSummary, FSaveSummary>>;

export type SaveTypeNameParity = [ Options, Summary ];
