// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FNavigationPoint,
	FNavigationProfile,
	FNavigationRequest,
	FNavigationResult,
	NavigationPoint,
	NavigationProfile,
	NavigationRequest,
	NavigationResult,
} from "@cse/navigation";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Point = Check<Equal<NavigationPoint, FNavigationPoint>>;
type Profile = Check<Equal<NavigationProfile, FNavigationProfile>>;
type Request = Check<Equal<NavigationRequest, FNavigationRequest>>;
type Result = Check<Equal<NavigationResult, FNavigationResult>>;

export type NavigationTypeNameParity = [
	Point,
	Profile,
	Request,
	Result,
];
