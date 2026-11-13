// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Material } from "three/webgpu";

/** Instance rows store the index as float32. Zero means no material. */
export const MaxGpuMaterialIndex = 0x00ffffff;

interface MaterialRecord {
	Material: Material;
	Owners: Set<object>;
}

/**
 * Scene-local identities for borrowed materials. Indices are never assigned
 * to a different material, so a stale GPU row cannot name a new asset.
 * Only active leases hold strong references; releasing one never disposes
 * the caller's material. GPU parameter storage is separate from identity.
 */
export class GpuMaterialRegistry {
	private readonly _ids = new WeakMap<Material, number>();

	private readonly _records = new Map<number, MaterialRecord>();

	private _next = 1;

	public get Count(): number {
		return this._records.size;
	}

	public Acquire( material: Material, owner: object ): number {
		let index = this._ids.get( material );

		if ( index === undefined ) {
			if ( this._next > MaxGpuMaterialIndex ) {
				throw new RangeError(
					"GPU material index space is exhausted.",
				);
			}
			index = this._next++;
			this._ids.set( material, index );
		}
		let record = this._records.get( index );

		if ( record === undefined ) {
			record = { Material: material, Owners: new Set() };
			this._records.set( index, record );
		}
		record.Owners.add( owner );
		return index;
	}

	public Release( index: number, owner: object ): void {
		const record = this._records.get( index );

		if ( record?.Owners.delete( owner ) && record.Owners.size === 0 ) {
			this._records.delete( index );
		}
	}

	/** Visit each active borrowed material once, regardless of lease count. */
	public ForEach(
		visit: ( material: Material, index: number ) => void,
	): void {
		for ( const [ index, record ] of this._records ) {
			visit( record.Material, index );
		}
	}

	/** The active borrowed material, or null for unknown/released indices. */
	public Get( index: number ): Material | null {
		return this._records.get( index )?.Material ?? null;
	}
}
