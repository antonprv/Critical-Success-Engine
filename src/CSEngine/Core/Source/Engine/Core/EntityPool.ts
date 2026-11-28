// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FVec3 } from "../Math/Vec3";
import {
	LegacyToBlenderRotation,
	LegacyToBlenderVector,
} from "../Math/WorldBasis";
import { CComponent } from "./Component";
import type { CSEntity } from "./Entity";
import {
	DefaultCoordinateVersion,
	type FEntityManifest,
} from "./EntityManifest";
import type { CSEntityWorld } from "./EntityWorld";

export interface FEntityPoolOptions {
	/**
	 * Upper bound on entities the pool creates. When all are in use, the oldest
	 * active one is recycled.
	 */
	MaxSize?: number;
}

/**
 * Marks an entity as owned by a pool, so `Despawn` knows to return it there.
 */
export class CPooledEntity extends CComponent {
	public Pool: CSEntityPool | null = null;
}

/**
 * Reuses entities instead of spawning and destroying them (bullets, effects,
 * debris). Released entities are switched off (`Active = false`): their
 * components hide meshes and leave the physics world in OnDisable, and come
 * back in OnEnable when the entity is acquired again.
 */
export class CSEntityPool {
	private readonly _available: CSEntity[] = [];

	private readonly _active: CSEntity[] = [];

	private readonly _maxSize: number;

	public constructor(
		private readonly _world: CSEntityWorld,
		private readonly _build: () => FEntityManifest,
		options: FEntityPoolOptions = {},
	) {
		this._maxSize = options.MaxSize ?? 64;
	}

	public get ActiveCount(): number {
		return this._active.length;
	}

	public get AvailableCount(): number {
		return this._available.length;
	}

	public get TotalCount(): number {
		return this._active.length + this._available.length;
	}

	/**
	 * An entity at native Blender `position`: a released one, a new one, or (at
	 * MaxSize) the oldest active one. `prepare` runs before the entity wakes up
	 * or is switched back on - set per-use state there (velocity, color...).
	 */
	public Acquire(
		position: FVec3,
		prepare?: ( entity: CSEntity ) => void,
	): CSEntity {
		this.ForgetInternal();

		const entity = this._available.pop()
			?? ( this.TotalCount < this._maxSize ? null : this.RecycleInternal() );

		if ( !entity ) {
			return this.CreateInternal( position, prepare );
		}

		entity.Transform.Teleport( position );
		prepare?.( entity );
		this._active.push( entity );
		entity.Active = true;
		return entity;
	}

	/**
	 * Explicit version-1 placement adapter; prepare still uses native live
	 * APIs.
	 */
	public AcquireLegacy(
		position: FVec3,
		prepare?: ( entity: CSEntity ) => void,
	): CSEntity {
		return this.Acquire(
			FVec3.FromTuple( LegacyToBlenderVector( position.ToTuple() ) ),
			prepare,
		);
	}

	public Release( entity: CSEntity ): void {
		const index = this._active.indexOf( entity );

		if ( index < 0 ) {
			return;
		}

		this._active.splice( index, 1 );
		entity.Active = false;
		this._available.push( entity );
	}

	private CreateInternal(
		position: FVec3,
		prepare?: ( entity: CSEntity ) => void,
	): CSEntity {
		const manifest = this._build();
		const version = manifest.coordinateVersion
			?? DefaultCoordinateVersion;

		if ( version !== 1 && version !== 2 ) {
			throw new Error(
				`Entity "${ manifest.name }" has an unsupported coordinate `
					+ "version.",
			);
		}
		const entity = this._world.Spawn(
			{ ...manifest, coordinateVersion: 2, position: position.ToTuple(),
				...( manifest.rotation && { rotation: version === 1
					? LegacyToBlenderRotation( manifest.rotation )
					: manifest.rotation } ) },
		);
		entity.AddComponent( new CPooledEntity() ).Pool = this;
		prepare?.( entity );
		this._active.push( entity );
		return entity;
	}

	private RecycleInternal(): CSEntity {
		const oldest = this._active[0]!;
		this.Release( oldest );
		return this._available.pop()!;
	}

	/**
	 * Entities destroyed elsewhere (scene unload, a script) are no longer the
	 * pool's.
	 */
	private ForgetInternal(): void {
		for ( const list of [this._available, this._active] ) {
			for ( let i = list.length - 1; i >= 0; i-- ) {
				if ( list[i]!.IsDestroyed ) {
					list.splice( i, 1 );
				}
			}
		}
	}
}

/** Returns a pooled entity to its pool, or destroys any other entity. */
export function Despawn( entity: CSEntity ): void {
	const pool = entity.GetComponent( CPooledEntity )?.Pool;

	if ( pool ) {
		pool.Release( entity );
	}
	else {
		entity.Destroy();
	}
}

/** @deprecated Use FEntityPoolOptions. */
export type { FEntityPoolOptions as EntityPoolOptions };

/** @deprecated Use the C-prefixed component names. */
export {
	CPooledEntity as PooledEntity,
};

/** @deprecated Use CSEntityPool. */
export { CSEntityPool as EntityPool };
