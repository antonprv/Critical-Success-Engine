// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	CompiledLevelGeometry,
	FCompiledLevelGeometry,
} from "@cse/compiled-maps";
import type {
	FSectorBounds,
	SectorBounds,
} from "../../Modules/Engine/CompiledMaps/Source/SectorBounds.ts";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Geometry = Check<Equal<CompiledLevelGeometry, FCompiledLevelGeometry>>;
type Bounds = Check<Equal<SectorBounds, FSectorBounds>>;

export type CompiledMapTypeNameParity = [ Geometry, Bounds ];
