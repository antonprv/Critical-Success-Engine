// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	AddressedEntity,
	FAddressedEntity,
} from "../../../Modules/SceneEdit/Source/StableAddress";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;
type Entity = Check<Equal<AddressedEntity, FAddressedEntity>>;

export type AddressedEntityNameParity = Entity;
