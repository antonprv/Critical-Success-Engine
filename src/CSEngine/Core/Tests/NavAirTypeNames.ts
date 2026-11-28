// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	AirLink,
	AirRoadmap,
	FAirLink,
	FAirRoadmap,
} from "@cse/nav-air";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Link = Check<Equal<AirLink, FAirLink>>;
type Roadmap = Check<Equal<AirRoadmap, FAirRoadmap>>;

export type NavAirTypeNameParity = [ Link, Roadmap ];
