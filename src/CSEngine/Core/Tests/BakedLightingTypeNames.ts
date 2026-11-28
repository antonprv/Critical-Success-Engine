// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	BakedLightingManifest,
	BakedProbeField,
	FBakedLightingManifest,
	FBakedProbeField,
	FLightingHashes,
	FLightingQuality,
	LightingHashes,
	LightingQuality,
} from "@cse/baked-lighting";

type Equal<A, B> =
	( <T>() => T extends A ? 1 : 2 ) extends
	( <T>() => T extends B ? 1 : 2 ) ? true : false;
type Check<T extends true> = T;

type Quality = Check<Equal<LightingQuality, FLightingQuality>>;
type Hashes = Check<Equal<LightingHashes, FLightingHashes>>;
type Field = Check<Equal<BakedProbeField, FBakedProbeField>>;
type Manifest = Check<Equal<BakedLightingManifest, FBakedLightingManifest>>;

export type BakedLightingTypeNameParity = [
	Quality,
	Hashes,
	Field,
	Manifest,
];
