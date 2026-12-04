// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSceneManifest } from "../Core/EntityManifest";
import type { TComponentConstructor } from "../Core/Component";
import { GetComponentDisplayName } from "../Core/ComponentNames";
import {
	IsComponentPresentation,
	type FComponentPresentation,
} from "../Core/ComponentPresentation";
import type { FMapAsset } from "./CSMapLoader";
import type { FMapDocument } from "./MapDocument";

type FSceneInfo = Pick<FSceneManifest, "id" | "name" | "description">;

/**
 * Scenes available in the menu, in registration order (the first one is loaded
 * at startup).
 */
export class CSSceneRegistry {
	private readonly _scenes = new Map<string, FSceneManifest>();

	private readonly _maps = new Map<string, FMapAsset>();

	private readonly _mapComponents = new Map<string, TComponentConstructor>();

	private readonly _mapComponentPresentations = new Map<
		TComponentConstructor,
		FComponentPresentation
	>();

	/** Standalone registries can opt into synthetic scene fixtures. */
	public constructor( private readonly bAuthoredOnly = false ) {
	}

	public Register( scene: FSceneManifest ): this {
		if ( this.bAuthoredOnly ) {
			throw new Error(
				"Only authored maps can be loaded by the engine.",
			);
		}
		if ( this._scenes.has( scene.id ) ) {
			throw new Error( `Scene "${ scene.id }" is already registered.` );
		}
		this._scenes.set( scene.id, scene );
		return this;
	}

	public Get( id: string ): FSceneManifest | undefined {
		return this._scenes.get( id );
	}

	public get All(): FSceneManifest[] {
		return [...this._scenes.values()];
	}

	public get First(): FSceneManifest | undefined {
		return this._scenes.values().next().value;
	}

	public RegisterMap( asset: FMapAsset ): void {
		if ( this._maps.has( asset.id ) ) {
			throw new Error( `Map "${ asset.id }" is already registered.` );
		}
		this._maps.set( asset.id, asset );
	}

	public RegisterMapComponent(
		type: string, constructor: TComponentConstructor,
		presentation?: FComponentPresentation,
	): void {
		if ( presentation && !IsComponentPresentation( presentation ) ) {
			throw new Error(
				`Invalid map component presentation for "${ type }".`,
			);
		}
		const previousPresentation = this._mapComponentPresentations.get(
			constructor,
		);

		if ( presentation && previousPresentation
			&& ( previousPresentation.Icon !== presentation.Icon
				|| previousPresentation.Subsystem
					!== presentation.Subsystem ) ) {
			throw new Error(
				`Map component presentation for "${ type }" is already `
					+ "registered.",
			);
		}

		const displayName = GetComponentDisplayName( type, constructor );

		for ( const key of [type, displayName] ) {
			this.AssertMapComponentKeyInternal( key, constructor );
		}
		this._mapComponents.set( type, constructor );
		this._mapComponents.set( displayName, constructor );
		if ( presentation ) {
			this._mapComponentPresentations.set(
				constructor,
				Object.freeze( { ...presentation } ),
			);
		}
	}

	/** Preserve an exact serialized alias without deriving a display key. */
	public RegisterMapComponentAlias(
		alias: string, constructor: TComponentConstructor,
	): void {
		this.AssertMapComponentKeyInternal( alias, constructor );
		this._mapComponents.set( alias, constructor );
	}

	private AssertMapComponentKeyInternal(
		key: string, constructor: TComponentConstructor,
	): void {
		const previous = this._mapComponents.get( key );

		if ( previous && previous !== constructor ) {
			throw new Error(
				`Map component "${ key }" is already registered.`,
			);
		}
	}

	public GetMapComponentPresentation( type: string ): FComponentPresentation
		| undefined {
		const constructor = this._mapComponents.get( type );

		return constructor
			? this._mapComponentPresentations.get( constructor )
			: undefined;
	}

	public GetMap( id: string ): FMapAsset | undefined {
		return this._maps.get( id );
	}

	public get SceneInfos(): FSceneInfo[] {
		return [
			...this._maps.values(),
			...this.All.filter( ( scene ) => !this._maps.has( scene.id ) ),
		];
	}

	public ResolveMapManifest(
		{ version: _version, entities, ...map }: FMapDocument,
	): FSceneManifest {
		return {
			...map,
			entities: entities.map( ( entity ) => ( {
				...entity,
				components: entity.components.map(
					( { type, props, ...component } ) => {
						const constructor = this._mapComponents.get( type );

						if ( !constructor ) {
							throw new Error(
								`Unknown map component "${ type }" on `
								+ `"${ entity.name }".`,
							);
						}
						for ( const key of Object.keys( props ) ) {
							if ( key.startsWith( "_" ) || key === "Entity"
							|| key in constructor.prototype ) {
								throw new Error(
									`Invalid map property "${ key }" on `
									+ `"${ type }".`,
								);
							}
						}
						return { ...component, type: constructor, props };
					},
				),
			} ) ),
		};
	}
}

/** Legacy constructor name. Same function as {@link CSSceneRegistry}. */
export { CSSceneRegistry as SceneRegistry };
