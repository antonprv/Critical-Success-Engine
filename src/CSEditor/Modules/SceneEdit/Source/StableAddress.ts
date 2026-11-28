// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A selection address that stays put when the list order or the visible name changes. */
export interface FEntityAddress {
	LocationId: string;
	InstanceId: string;
	LocalId: string;
}

export interface FAddressedEntity {
	Address: FEntityAddress;
	Name: string;
}

export function SameAddress(left: FEntityAddress, right: FEntityAddress): boolean {
	return left.LocationId === right.LocationId
		&& left.InstanceId === right.InstanceId
		&& left.LocalId === right.LocalId;
}

/** Renames one entity. Its address is copied unchanged. */
export function RenameAddressed(entities: readonly FAddressedEntity[], localId: string, name: string): FAddressedEntity[] {
	return entities.map((entity) => entity.Address.LocalId === localId
		? { Address: { ...entity.Address }, Name: name }
		: { Address: { ...entity.Address }, Name: entity.Name });
}

/** Moves one entity. Addresses stay on the same records. */
export function ReorderAddressed(entities: readonly FAddressedEntity[], localId: string, to: number): FAddressedEntity[] {
	const index = entities.findIndex((entity) => entity.Address.LocalId === localId);
	if (index < 0 || to < 0 || to >= entities.length || index === to) {
		return entities.map((entity) => ({ Address: { ...entity.Address }, Name: entity.Name }));
	}
	const next = entities.map((entity) => ({ Address: { ...entity.Address }, Name: entity.Name }));
	const [moved] = next.splice(index, 1);
	if (!moved) return next;
	next.splice(to, 0, moved);
	return next;
}

/** @deprecated Use FEntityAddress. */
export type { FEntityAddress as EntityAddress };

/** @deprecated Use FAddressedEntity. */
export type { FAddressedEntity as AddressedEntity };
