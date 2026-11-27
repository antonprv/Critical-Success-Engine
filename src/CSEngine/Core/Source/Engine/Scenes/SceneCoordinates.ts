// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSceneManifest } from "../Core/EntityManifest";
import { PrepareComponentCoordinates } from "../Core/ComponentCoordinates";
import {
	LegacyToBlenderExtents,
	BlenderToLegacyVector, LegacyToBlenderRotation, LegacyToBlenderVector,
} from "../Math/WorldBasis";
import type { FVec3Tuple } from "../Math/Vec3";
import { DefaultGravity } from "../../Workers/Common/EngineConstants";

function SceneVersion( scene: FSceneManifest ): 1 | 2 {
	// Omitted scene documents stay version 1. Direct spawns use
	// DefaultCoordinateVersion instead.
	const version = scene.coordinateVersion ?? 1;

	if ( version !== 1 && version !== 2 ) {
		throw new Error(
			`Scene "${ scene.id }" has an unsupported coordinate version.`,
		);
	}
	return version;
}

/** Authored world gravity for the native PhysicsService.ResetWorld boundary. */
export function ReadSceneGravity( scene: FSceneManifest ): FVec3Tuple {
	const version = SceneVersion( scene );

	if ( !scene.gravity ) {
		return LegacyToBlenderVector( DefaultGravity );
	}
	return version === 2
		? [...scene.gravity]
		: LegacyToBlenderVector( scene.gravity );
}

/**
 * Native entity poses; legacy scene-level data/property adapters remain
 * explicit.
 */
export function ToRuntimeScene( scene: FSceneManifest ): FSceneManifest {
	const version = SceneVersion( scene );

	return {
		...scene,
		coordinateVersion: 1,
		...( version === 2
			&& scene.gravity
			&& { gravity: BlenderToLegacyVector( scene.gravity ) } ),
		entities: scene.entities.map( ( entity ) => {
			const poseVersion = entity.coordinateVersion ?? version;

			if ( poseVersion !== 1 && poseVersion !== 2 ) {
				throw new Error(
					`Entity "${ entity.name }" has an unsupported coordinate `
						+ "version.",
				);
			}
			return {
				...entity,
				coordinateVersion: 2 as const,
				...( entity.scale && { scale: poseVersion === 2
					? [...entity.scale] as FVec3Tuple
					: LegacyToBlenderExtents( entity.scale ) } ),
				...( entity.position && { position: poseVersion === 2
					? [...entity.position] as FVec3Tuple
					: LegacyToBlenderVector( entity.position ) } ),
				...( entity.rotation && { rotation: poseVersion === 2
					? [...entity.rotation] as [number, number, number, number]
					: LegacyToBlenderRotation( entity.rotation ) } ),
				components: entity.components.map(
					component => PrepareComponentCoordinates(
						component,
						version,
					),
				),
			};
		} ),
	};
}
