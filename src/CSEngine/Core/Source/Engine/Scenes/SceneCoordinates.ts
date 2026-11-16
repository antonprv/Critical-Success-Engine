// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { SceneManifest } from "../Core/EntityManifest";
import { BlenderToLegacyRotation, BlenderToLegacyVector } from "../Math/WorldBasis";

/** Normalize authored scene data before legacy runtime systems read it. */
export function ToRuntimeScene( scene: SceneManifest ): SceneManifest {
	if ( scene.coordinateVersion === undefined || scene.coordinateVersion === 1 ) {
		return scene;
	}
	if ( scene.coordinateVersion !== 2 ) {
		throw new Error( `Scene "${ scene.id }" has an unsupported coordinate version.` );
	}
	return {
		...scene,
		coordinateVersion: 1,
		...( scene.gravity && { gravity: BlenderToLegacyVector( scene.gravity ) } ),
		entities: scene.entities.map( ( entity ) => ( {
			...entity,
			...( entity.position && { position: BlenderToLegacyVector( entity.position ) } ),
			...( entity.rotation && { rotation: BlenderToLegacyRotation( entity.rotation ) } ),
			components: entity.components.map( ( component ) => {
				const { type, props } = component;
				return props && type.ToLegacySceneProps
					? { type, props: type.ToLegacySceneProps( props ) }
					: component;
			} ),
		} ) ),
	};
}
