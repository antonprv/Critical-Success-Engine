// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CComponent, TComponentConstructor } from "./Component";
import type { IEngineContext } from "./EngineContext";
import { CSTransform } from "./Transform";
import type { FVec3Tuple } from "../Math/Vec3";

/**
 * A bag of components with a transform. Ids are unique across the whole session
 * (scene reloads never reuse them).
 */
export class CSEntity {
	public readonly Id: number;

	/** Identifier within the source scene, when the manifest supplies one. */
	public readonly LocalEntityId: string | undefined;

	public Name: string;

	/** Authored local scale in native axes. */
	public Scale: FVec3Tuple = [1, 1, 1];

	public readonly Tags = new Set<string>();

	public readonly Transform: CSTransform;

	/**
	 * Temporary adapter for components and scenes that still use version-1
	 * axes.
	 */
	public readonly LegacyTransform: CSTransform;

	public readonly Engine: IEngineContext;

	private bIsActive = true;

	private readonly _components: CComponent[] = [];

	private bIsDestroyed = false;

	/** transform: in the world's store (EntityWorld.Spawn); else its own. */
	public constructor(
		id: number,
		name: string,
		engine: IEngineContext,
		transform: CSTransform = new CSTransform(),
		localEntityId?: string,
	) {
		this.Id = id;
		this.LocalEntityId = localEntityId;
		this.Name = name;
		this.Engine = engine;
		this.Transform = transform.InBasis( "blender" );
		this.LegacyTransform = transform.InBasis( "legacy" );
	}

	/**
	 * Inactive entities skip every per-frame and per-step hook. Changing it
	 * runs OnEnable / OnDisable on awake components.
	 */
	public get Active(): boolean {
		return this.bIsActive;
	}

	public set Active( active: boolean ) {
		if ( this.bIsActive === active ) {
			return;
		}
		this.bIsActive = active;
		this.Engine.World.NotifyActiveChanged( this );
	}

	/** Top-to-bottom iteration order == manifest order. */
	public get Components(): readonly CComponent[] {
		return this._components;
	}

	public get IsDestroyed(): boolean {
		return this.bIsDestroyed;
	}

	public AddComponent<T extends CComponent>( component: T ): T {
		component.Entity = this;
		this._components.push( component );
		// Components added after the entity went live (runtime spawn) still get
		// their Awake/Start.
		this.Engine.World.NotifyComponentAdded( component );
		return component;
	}

	public GetComponent<T extends CComponent>(
		type: TComponentConstructor<T> | ( abstract new () => T ),
	): T | undefined {
		for ( const component of this._components ) {
			if ( component instanceof type ) {
				return component;
			}
		}
		return undefined;
	}

	public GetComponents<T extends CComponent>(
		type: TComponentConstructor<T> | ( abstract new () => T ),
	): T[] {
		return this._components.filter( ( c ): c is T => c instanceof type );
	}

	public RequireComponent<T extends CComponent>(
		type: TComponentConstructor<T> | ( abstract new () => T ),
	): T {
		const found = this.GetComponent( type );

		if ( !found ) {
			throw new Error(
				`Entity "${ this.Name }" (#${ this.Id }) has `
					+ `no ${ ( type as { name: string; } ).name }.`,
			);
		}
		return found;
	}

	/**
	 * Queued: OnDestroy runs at the end of the current frame/step, never in the
	 * middle of someone's hook.
	 */
	public Destroy(): void {
		if ( this.bIsDestroyed ) {
			return;
		}
		this.bIsDestroyed = true;
		this.Engine.World.QueueDestroy( this );
	}
}

/** Legacy constructor name. Same function as {@link CSEntity}. */
export { CSEntity as Entity };
