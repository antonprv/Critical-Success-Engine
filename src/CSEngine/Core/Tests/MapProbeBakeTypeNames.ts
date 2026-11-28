// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FMapProbeBakeOptions,
	MapProbeBakeOptions,
} from "../../Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Options = Check<Equal<MapProbeBakeOptions, FMapProbeBakeOptions>>;

export type MapProbeBakeTypeNameParity = [ Options ];
