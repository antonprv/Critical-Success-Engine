import type { Entity } from "../../../../Core/Source/Engine/Core/Entity.ts";
import type {
	SceneManifest,
} from "../../../../Core/Source/Engine/Core/EntityManifest.ts";
import type {
	EntityWorld,
} from "../../../../Core/Source/Engine/Core/EntityWorld.ts";
import { Quat } from "../../../../Core/Source/Engine/Math/Quat.ts";
import { Vec3 } from "../../../../Core/Source/Engine/Math/Vec3.ts";
import {
	LegacyToBlenderVector,
	LegacyToBlenderRotation,
} from "../../../../Core/Source/Engine/Math/WorldBasis.ts";
import {
	ToRuntimeScene,
} from "../../../../Core/Source/Engine/Scenes/SceneCoordinates.ts";
import {
	BuildSceneIndex,
	type WorldEntityAddress,
} from "../../WorldData/Source/Index.ts";
import type { WorldInstanceActivator } from "./Index.ts";

export interface WorldEntityInstance {
	find( localEntityId: string ): Entity | undefined;
}

/** Reads saved scene-local positions in the Blender basis. */
export type WorldEntityPositionReader = (
	address: Readonly<WorldEntityAddress>,
) => readonly [number, number, number] | undefined;

/**
 * Spawn authored entities in an existing ECS world at a game-logic boundary.
 */
export function CreateWorldEntityActivator(
	world: EntityWorld,
	resolveScene: ( sceneId: string ) => SceneManifest | undefined,
	readPosition?: WorldEntityPositionReader,
): WorldInstanceActivator<WorldEntityInstance> {
	return ( { locationId, instanceId, placement, signal, coordinateVersion } ) => {
		const source = resolveScene( placement.sceneId );

		if ( source?.id !== placement.sceneId ) {
			throw new Error( `Scene "${ placement.sceneId }" is unavailable` );
		}
		const scene = ToRuntimeScene( source );
		const { localEntityIds } = BuildSceneIndex( scene );
		const origin = Vec3.FromTuple(
			coordinateVersion === 2 ? placement.position
				: LegacyToBlenderVector( placement.position ),
		);
		const orientation = Quat.FromTuple(
			coordinateVersion === 2 ? placement.rotation
				: LegacyToBlenderRotation( placement.rotation ),
		).Normalized();
		const entities = new Map<string, Entity>();
		const release = () => {
			for ( const entity of entities.values() ) {
				entity.Destroy();
			}
			world.FlushDestroyed();
			entities.clear();
		};

		try {
			for ( const [index, entity] of scene.entities.entries() ) {
				signal.throwIfAborted();
				const localEntityId = localEntityIds[index]!;
				const saved = readPosition?.( {
					locationId, instanceId, localEntityId,
				} );

				if ( saved && !saved.every( Number.isFinite ) ) {
					throw new RangeError( `Invalid saved position for "${ localEntityId }"` );
				}
				const localPosition = Vec3.FromTuple(
					saved ?? entity.position ?? [0, 0, 0],
				);
				const localRotation = Quat.FromTuple(
					entity.rotation ?? [0, 0, 0, 1],
				);
				const position = orientation.Rotate( localPosition )
					.Add( origin );
				const rotation = orientation.Mul( localRotation );
				entities.set( localEntityId, world.Spawn( {
					...entity, position: position.ToTuple(),
					rotation: rotation.ToTuple(),
				} ) );
			}
			signal.throwIfAborted();
		} catch ( error ) {
			release();
			throw error;
		}
		return {
			value: {
				find( localEntityId ) {
					const entity = entities.get( localEntityId );

					return entity?.IsDestroyed ? undefined : entity;
				},
			},
			release,
		};
	};
}
