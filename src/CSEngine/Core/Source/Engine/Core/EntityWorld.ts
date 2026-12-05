// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSLogger } from "../../Logging/Logger";
import { FQuat } from "../Math/Quat";
import { FVec2 } from "../Math/Vec2";
import { FVec3 } from "../Math/Vec3";
import type { CSInputService } from "../Services/InputService";
import type { CSUiService } from "../Services/UiService";
import { CComponent } from "./Component";
import { PrepareComponentCoordinates } from "./ComponentCoordinates";
import type { IEngineContext } from "./EngineContext";
import { CSEntity } from "./Entity";
import {
	DefaultCoordinateVersion,
	type FEntityManifest,
} from "./EntityManifest";
import { CSTransform } from "./Transform";
import { CSTransformStore } from "./TransformStore";

type FEntityHook = ( component: CComponent ) => void;

/** The hooks the world runs every frame (their order: HookFlags'). */
const Hooks = [
	"OnInputUpdate",
	"Update",
	"OnUIUpdate",
	"OnPhysicsSync",
	"OnPhysicsUpdate",
] as const;

type FEntityHookName = typeof Hooks[number];

/**
 * Which of the per-frame hooks a class of component has of its own (not
 * the base class's no-op), worked out once a class: a component without
 * one isn't called for it (10 000 boxes cost nothing there).
 */
const HookFlags = new Map<unknown, boolean[]>();

function HydrateVectorAxes( value: unknown, dimensions: 2 | 3 ): FVec2 | FVec3 | undefined {
	if ( value === null || typeof value !== "object" ) {
		return undefined;
	}
	const prototype = Object.getPrototypeOf( value );

	if ( ( prototype !== null && prototype !== Object.prototype )
		|| Object.keys( value ).length !== dimensions ) {
		return undefined;
	}
	const x = Object.getOwnPropertyDescriptor( value, "X" )?.value;
	const y = Object.getOwnPropertyDescriptor( value, "Y" )?.value;

	if ( !Number.isFinite( x ) || !Number.isFinite( y ) ) {
		return undefined;
	}
	if ( dimensions === 2 ) {
		return new FVec2( x, y );
	}
	const z = Object.getOwnPropertyDescriptor( value, "Z" )?.value;

	return Number.isFinite( z ) ? new FVec3( x, y, z ) : undefined;
}

function HasHook( component: CComponent, hook: number ): boolean {
	const type = component.constructor;
	let flags = HookFlags.get( type );

	if ( !flags ) {
		const base = CComponent.prototype as unknown as Record<string, unknown>;
		const own = Object.getPrototypeOf( component ) as
			Record<string, unknown>;

		flags = Hooks.map( ( name ) => own[name] !== base[name] );
		HookFlags.set( type, flags );
	}
	return flags[hook]!;
}

/**
 * The live entities and the driver of every hook: entities in spawn order,
 * components in manifest order. Spawns and destroys during a pass take effect
 * after it, so no hook sees the collection change.
 */
export class CSEntityWorld {
	private readonly _engine: IEngineContext;

	private readonly _byId = new Map<number, CSEntity>();

	private _ordered: CSEntity[] = [];

	private readonly _awakeQueue: CComponent[] = [];

	private readonly _startQueue: CComponent[] = [];

	private readonly _destroyQueue: CSEntity[] = [];

	private _nextEntityId = 1;

	/**
	 * Per hook, the started components that have it, in entity then
	 * component order (null: to be gathered again - something started or
	 * was destroyed). A pass walks only them, not every entity.
	 */
	private readonly _hooked: ( CComponent[] | null )[] =
		Hooks.map( () => null );

	/**
	 * Entities that draw something - registered by MeshRenderer, read when
	 * building each frame.
	 */
	public readonly Renderables = new Map<number, CSEntity>();

	/** The entities' poses in dense arrays (docs/soa-design.md). */
	public readonly Poses = new CSTransformStore();

	/**
	 * The renderables again, dense (the frame goes over them in a row):
	 * `RenderCount` of them; a removed one takes the last one's place.
	 */
	public readonly RenderList: CSEntity[] = [];

	public get RenderCount(): number {
		return this._renderCount;
	}

	/** RenderList's slots in Poses, in the same order. */
	public RenderSlots = new Int32Array( 64 );

	private _renderCount = 0;

	/** Where a renderable is in RenderList, by entity id. */
	private readonly _renderAt = new Map<number, number>();

	/** An entity draws something (MeshRenderer): built into every frame. */
	public AddRenderable( entity: CSEntity ): void {
		if ( this._renderAt.has( entity.Id ) ) {
			return;
		}
		const slot = entity.LegacyTransform.Slot;
		this.Renderables.set( entity.Id, entity );
		if ( this._renderCount === this.RenderSlots.length ) {
			const slots = new Int32Array( this._renderCount * 2 );

			slots.set( this.RenderSlots );
			this.RenderSlots = slots;
		}
		this._renderAt.set( entity.Id, this._renderCount );
		this.RenderSlots[this._renderCount] = slot;
		this.RenderList[this._renderCount++] = entity;
	}

	/** It draws nothing any more. */
	public RemoveRenderable( id: number ): void {
		const at = this._renderAt.get( id );

		this.Renderables.delete( id );
		if ( at === undefined ) {
			return;
		}
		this._renderAt.delete( id );
		const last = this.RenderList[--this._renderCount]!;

		this.RenderList[this._renderCount] = undefined!;
		if ( last.Id !== id ) {
			this.RenderList[at] = last;
			this.RenderSlots[at] = this.RenderSlots[this._renderCount]!;
			this._renderAt.set( last.Id, at );
		}
	}

	public constructor( engine: IEngineContext ) {
		this._engine = engine;
	}

	public get Entities(): readonly CSEntity[] {
		return this._ordered;
	}

	public get Count(): number {
		return this._ordered.length;
	}

	public Get( id: number ): CSEntity | undefined {
		return this._byId.get( id );
	}

	public FindByName( name: string ): CSEntity | undefined {
		return this._ordered.find(
			( entity ) => entity.Name === name && !entity.IsDestroyed,
		);
	}

	public FindByTag( tag: string ): CSEntity[] {
		return this._ordered.filter(
			( entity ) => entity.Tags.has( tag ) && !entity.IsDestroyed,
		);
	}

	//#region Spawning / destroying

	/**
	 * Creates the entity and its components; Awake/Start follow on the next
	 * FlushLifecycle.
	 */
	public Spawn( manifest: FEntityManifest ): CSEntity {
		const version = manifest.coordinateVersion ?? DefaultCoordinateVersion;

		if ( version !== 1 && version !== 2 ) {
			throw new Error(
				`Entity "${ manifest.name }" has an unsupported coordinate `
					+ "version.",
			);
		}
		const bHasTransform = manifest.hasTransform !== false;

		if ( !bHasTransform ) {
			if ( manifest.position !== undefined
				|| manifest.rotation !== undefined
				|| manifest.scale !== undefined ) {
				throw new Error(
					`Entity "${ manifest.name }" defines a pose `
						+ "without Transform.",
				);
			}
			const spatial = manifest.components.find(
				component => component.type.bRequiresTransform !== false,
			);

			if ( spatial ) {
				throw new Error(
					`${ spatial.type.name } requires Transform `
						+ `on "${ manifest.name }".`,
				);
			}
		}
		const components = manifest.components.map(
			definition => PrepareComponentCoordinates( definition ),
		);
		const entity = new CSEntity(
			this._nextEntityId++,
			manifest.name,
			this._engine,
			bHasTransform ? new CSTransform( this.Poses ) : null,
			manifest.localEntityId,
		);

		if ( bHasTransform ) {
			const pose = version === 2
				? entity.Transform : entity.LegacyTransform;

			if ( manifest.scale ) {
				const [x, y, z] = manifest.scale;
				entity.Scale = version === 2 ? [x, y, z] : [x, z, y];
			}
			if ( manifest.position ) {
				pose.Teleport( FVec3.FromTuple( manifest.position ) );
			}
			if ( manifest.rotation ) {
				pose.Teleport(
					pose.Position,
					FQuat.FromTuple( manifest.rotation ),
				);
			}
		}
		for ( const tag of manifest.tags ?? [] ) {
			entity.Tags.add( tag );
		}

		this._byId.set( entity.Id, entity );
		this._ordered.push( entity );

		try {
			for ( const definition of components ) {
				const component = new definition.type();

				if ( definition.props ) {
					const props = { ...definition.props };

					for ( const [key, value] of Object.entries( props ) ) {
						const initial = Object.getOwnPropertyDescriptor( component, key )?.value;

						if ( initial instanceof FVec3 && Object.getPrototypeOf( initial ) === FVec3.prototype ) {
							props[key] = HydrateVectorAxes( value, 3 ) ?? value;
						} else if ( initial instanceof FVec2 && Object.getPrototypeOf( initial ) === FVec2.prototype ) {
							props[key] = HydrateVectorAxes( value, 2 ) ?? value;
						}
					}
					Object.assign( component, props );
				}
				entity.AddComponent( component );
			}
		} catch ( error ) {
			entity.Destroy();
			throw error;
		}
		return entity;
	}

	public NotifyComponentAdded( component: CComponent ): void {
		// its @Inject fields, before anything of it runs
		const container = this._engine.Container;

		if ( container ) {
			try {
				container.Inject( component );
			} catch ( error ) {
				CSLogger.LogException(
					error,
					`[DI] ${ component.constructor.name } on `
						+ `"${ component.Entity.Name }":`,
				);
			}
		}
		this._awakeQueue.push( component );
		this._startQueue.push( component );
	}

	public QueueDestroy( entity: CSEntity ): void {
		this._destroyQueue.push( entity );
	}

	/**
	 * Runs pending Awake hooks (all of them first), then pending Start hooks -
	 * repeat until nothing new was spawned.
	 */
	public FlushLifecycle(): void {
		while ( this._awakeQueue.length > 0 || this._startQueue.length > 0 ) {
			while ( this._awakeQueue.length > 0 ) {
				const component = this._awakeQueue.shift()!;

				if ( component.Entity.IsDestroyed ) {
					continue;
				}
				component._awoken = true;
				CSEntityWorld.RunInternal( component, "Awake", ( c ) => c.Awake() );
			}

			while ( this._startQueue.length > 0
				&& this._awakeQueue.length === 0 ) {
				const component = this._startQueue.shift()!;

				if ( component.Entity.IsDestroyed ) {
					continue;
				}
				component._started = true;
				this._hooked.fill( null );
				CSEntityWorld.RunInternal( component, "Start", ( c ) => c.Start() );
			}
		}
	}

	/**
	 * Runs OnDestroy for everything queued with Entity.Destroy() and drops
	 * those entities.
	 */
	public FlushDestroyed(): void {
		if ( this._destroyQueue.length === 0 ) {
			return;
		}

		const doomed = this._destroyQueue.splice(
			0,
			this._destroyQueue.length,
		);

		for ( const entity of doomed ) {
			this.TeardownInternal( entity );
		}

		this._hooked.fill( null );
		const gone = new Set( doomed );
		this._ordered = this._ordered.filter(
			( entity ) => !gone.has( entity ),
		);
	}

	/** Scene unload: destroys every entity (OnDestroy included) immediately. */
	public DestroyAll(): void {
		for ( const entity of this._ordered ) {
			entity.Destroy();
		}
		this.FlushDestroyed();
		this._awakeQueue.length = 0;
		this._startQueue.length = 0;
		this._byId.clear();
		// (the renderables went with their entities: Teardown)
	}

	private TeardownInternal( entity: CSEntity ): void {
		for ( const component of entity.Components ) {
			if ( component._awoken ) {
				CSEntityWorld.RunInternal(
					component,
					"OnDestroy",
					( c ) => c.OnDestroy(),
				);
			}
		}
		this._byId.delete( entity.Id );
		this.RemoveRenderable( entity.Id );
		if ( entity.HasTransform ) {
			entity.LegacyTransform.Release();
		}
	}

	//#endregion

	//#region Hook drivers

	private ForEachComponentInternal( hook: FEntityHook, name: FEntityHookName ): void {
		const index = Hooks.indexOf( name );
		// gathered before the pass: what it spawns waits for the next one
		const components = this._hooked[index] ??= this.HookedInternal( index );

		for ( const component of components ) {
			const entity = component.Entity;

			// checked as it comes: an earlier hook may have switched it off
			if ( !entity.Active || entity.IsDestroyed || !component.Enabled ) {
				continue;
			}
			CSEntityWorld.RunInternal( component, name, hook );
		}
	}

	/** The started components that have a hook of their own. */
	private HookedInternal( index: number ): CComponent[] {
		const hooked: CComponent[] = [];

		for ( const entity of this._ordered ) {
			for ( const component of entity.Components ) {
				if ( component._started && HasHook( component, index ) ) {
					hooked.push( component );
				}
			}
		}
		return hooked;
	}

	public RunInputUpdate( input: CSInputService, dt: number ): void {
		this.ForEachComponentInternal(
			( c ) => c.OnInputUpdate( input, dt ),
			"OnInputUpdate",
		);
	}

	public RunUpdate( dt: number ): void {
		this.ForEachComponentInternal( ( c ) => c.Update( dt ), "Update" );
	}

	public RunUiUpdate( ui: CSUiService, dt: number ): void {
		this.ForEachComponentInternal( ( c ) => c.OnUIUpdate( ui, dt ), "OnUIUpdate" );
	}

	public RunPhysicsSync(): void {
		this.ForEachComponentInternal( ( c ) => c.OnPhysicsSync(), "OnPhysicsSync" );
	}

	public RunPhysicsUpdate( dt: number ): void {
		this.ForEachComponentInternal(
			( c ) => c.OnPhysicsUpdate( dt ),
			"OnPhysicsUpdate",
		);
	}

	public NotifyActiveChanged( entity: CSEntity ): void {
		for ( const component of entity.Components ) {
			if ( !component._awoken ) {
				continue;
			}
			if ( entity.Active ) {
				CSEntityWorld.RunInternal( component, "OnEnable", ( c ) => c.OnEnable() );
			}
			else {
				CSEntityWorld.RunInternal(
					component,
					"OnDisable",
					( c ) => c.OnDisable(),
				);
			}
		}
	}

	/**
	 * Both sides get the callback, each with the other entity as argument (like
	 * Unity - Godot only notifies the Area).
	 */
	public DispatchOverlap(
		a: CSEntity,
		b: CSEntity,
		entered: boolean,
		isTrigger: boolean,
	): void {
		CSEntityWorld.NotifyOverlapInternal( a, b, entered, isTrigger );
		CSEntityWorld.NotifyOverlapInternal( b, a, entered, isTrigger );
	}

	private static NotifyOverlapInternal(
		target: CSEntity,
		other: CSEntity,
		entered: boolean,
		isTrigger: boolean,
	): void {
		if ( !target.Active || target.IsDestroyed ) {
			return;
		}
		for ( const component of target.Components ) {
			if ( !component.Enabled || !component._started ) {
				continue;
			}
			if ( isTrigger ) {
				CSEntityWorld.RunInternal(
					component,
					entered ? "OnTriggerEnter" : "OnTriggerExit",
					( c ) => ( entered
						? c.OnTriggerEnter( other )
						: c.OnTriggerExit( other ) ),
				);
			} else {
				CSEntityWorld.RunInternal(
					component,
					entered ? "OnCollisionEnter" : "OnCollisionExit",
					( c ) => ( entered
						? c.OnCollisionEnter( other )
						: c.OnCollisionExit( other ) ),
				);
			}
		}
	}

	/**
	 * One throwing script must not take the whole frame (or the other scripts)
	 * down with it.
	 */
	private static RunInternal(
		component: CComponent,
		hookName: string,
		hook: FEntityHook,
	): void {
		try {
			hook( component );
		} catch ( error ) {
			CSLogger.LogException(
				error,
				`[Script] ${ component.constructor.name }.${ hookName } threw `
					+ "on "
					+ `entity "${ component.Entity.Name }" `
					+ `(#${ component.Entity.Id }):`,
			);
		}
	}

	//#endregion
}

/** @deprecated Use CSEntityWorld. */
export { CSEntityWorld as EntityWorld };
