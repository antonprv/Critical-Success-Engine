// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CComponent, TComponentConstructor } from "./Component";
import type { IEngineContext } from "./EngineContext";
import { CSTransform } from "./Transform";
import type { FVec3Tuple } from "../Math/Vec3";

/**
 * A bag of components with an optional transform. Ids are unique per session
 * (scene reloads never reuse them).
 */
export class CSEntity {
	public readonly Id: number;

	/** Identifier within the source scene, when the manifest supplies one. */
	public readonly LocalEntityId: string | undefined;

	public Name: string;

	private _scale: FVec3Tuple | undefined;

	private readonly _transform: CSTransform | undefined;

	private readonly _legacyTransform: CSTransform | undefined;

	public readonly Tags = new Set<string>();

	public get HasTransform(): boolean {
		return this._transform !== undefined;
	}

	/** Authored local scale in native axes. */
	public get Scale(): FVec3Tuple {
		if ( !this._scale ) {
			throw new Error( `Entity "${ this.Name }" has no Transform.` );
		}
		return this._scale;
	}

	public set Scale( value: FVec3Tuple ) {
		if ( !this.HasTransform ) {
			throw new Error( `Entity "${ this.Name }" has no Transform.` );
		}
		this._scale = value;
	}

	public get Transform(): CSTransform {
		if ( !this._transform ) {
			throw new Error( `Entity "${ this.Name }" has no Transform.` );
		}
		return this._transform;
	}

	/** Temporary version-1 coordinate view of the same optional pose. */
	public get LegacyTransform(): CSTransform {
		if ( !this._legacyTransform ) {
			throw new Error( `Entity "${ this.Name }" has no Transform.` );
		}
		return this._legacyTransform;
	}

	public readonly Engine: IEngineContext;

	private bIsActive = true;

	private readonly _components: CComponent[] = [];

	private bIsDestroyed = false;

	/** transform: in the world's store (EntityWorld.Spawn); else its own. */
	public constructor(
		id: number,
		name: string,
		engine: IEngineContext,
		transform: CSTransform | null = new CSTransform(),
		localEntityId?: string,
	) {
		this.Id = id;
		this.LocalEntityId = localEntityId;
		this.Name = name;
		this.Engine = engine;
		this._transform = transform?.InBasis( "blender" );
		this._legacyTransform = transform?.InBasis( "legacy" );
		this._scale = transform ? [1, 1, 1] : undefined;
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
		const type = component.constructor as TComponentConstructor;

		if ( !this.HasTransform && type.bRequiresTransform !== false ) {
			throw new Error(
				`${ type.name } requires Transform on "${ this.Name }".`,
			);
		}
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
