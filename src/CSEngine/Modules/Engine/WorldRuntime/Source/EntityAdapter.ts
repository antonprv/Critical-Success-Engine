import type { CSEntity } from "../../../../Core/Source/Engine/Core/Entity.ts";
import type {
	FSceneManifest,
} from "../../../../Core/Source/Engine/Core/EntityManifest.ts";
import type {
	CSEntityWorld,
} from "../../../../Core/Source/Engine/Core/EntityWorld.ts";
import { FQuat } from "../../../../Core/Source/Engine/Math/Quat.ts";
import { FVec3 } from "../../../../Core/Source/Engine/Math/Vec3.ts";
import {
	LegacyToBlenderVector,
	LegacyToBlenderRotation,
} from "../../../../Core/Source/Engine/Math/WorldBasis.ts";
import {
	ToRuntimeScene,
} from "../../../../Core/Source/Engine/Scenes/SceneCoordinates.ts";
import {
	BuildSceneIndex,
	type FWorldEntityAddress,
} from "../../WorldData/Source/Index.ts";
import type { TWorldInstanceActivator, FWorldInstanceContext } from "./Index.ts";

export interface FWorldEntityInstance {
	find( localEntityId: string ): CSEntity | undefined;
}

/** Reads saved scene-local positions in the Blender basis. */
export type IWorldEntityPositionReader = (
	address: Readonly<FWorldEntityAddress>,
) => readonly [number, number, number] | undefined;

/** Resolve instance poses in the Blender basis for ECS and collision. */
export function CreateWorldEntityPlacement(
	{ locationId, instanceId, placement, coordinateVersion }:
	Pick<FWorldInstanceContext, "locationId" | "instanceId" | "placement"
			| "coordinateVersion">,
	readPosition?: IWorldEntityPositionReader,
) {
	const origin = FVec3.FromTuple(
		coordinateVersion === 2 ? placement.position
			: LegacyToBlenderVector( placement.position ),
	);
	const orientation = FQuat.FromTuple(
		coordinateVersion === 2 ? placement.rotation
			: LegacyToBlenderRotation( placement.rotation ),
	).Normalized();

	return ( localEntityId: string,
		position: readonly [number, number, number] = [0, 0, 0],
		rotation: readonly [number, number, number, number] = [0, 0, 0, 1],
	) => {
		const saved = readPosition?.(
			{ locationId, instanceId, localEntityId },
		);

		if ( saved && !saved.every( Number.isFinite ) ) {
			throw new RangeError(
				`Invalid saved position for "${ localEntityId }"`,
			);
		}

		return {
			position: orientation.Rotate( FVec3.FromTuple( saved ?? position ) )
				.Add( origin )
				.ToTuple(),
			rotation: orientation.Mul( FQuat.FromTuple( rotation ) ).ToTuple(),
		};
	};
}

/**
 * Spawn authored entities in an existing ECS world at a game-logic boundary.
 */
export function CreateWorldEntityActivator(
	world: CSEntityWorld,
	resolveScene: ( sceneId: string ) => FSceneManifest | undefined,
	readPosition?: IWorldEntityPositionReader,
): TWorldInstanceActivator<FWorldEntityInstance> {
	return ( context ) => {
		const { placement, signal } = context;
		const source = resolveScene( placement.sceneId );

		if ( source?.id !== placement.sceneId ) {
			throw new Error( `Scene "${ placement.sceneId }" is unavailable` );
		}
		const scene = ToRuntimeScene( source );
		const { localEntityIds } = BuildSceneIndex( scene );
		const place = CreateWorldEntityPlacement( context, readPosition );
		const entities = new Map<string, CSEntity>();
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
				entities.set( localEntityId, world.Spawn( {
					...entity,
					...( entity.hasTransform === false ? {} : place(
						localEntityId, entity.position, entity.rotation,
					) ),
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

/** @deprecated Use FWorldEntityInstance. */
export type { FWorldEntityInstance as WorldEntityInstance };

/** @deprecated Use IWorldEntityPositionReader. */
export type { IWorldEntityPositionReader as WorldEntityPositionReader };
