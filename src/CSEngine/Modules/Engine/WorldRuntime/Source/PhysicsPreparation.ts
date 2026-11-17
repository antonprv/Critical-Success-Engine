import type {
	PhysicsService,
	SpawnBodyArgs,
} from "../../../../Core/Source/Engine/Services/PhysicsService.ts";
import {
	WithTimeout,
} from "../../../../Core/Source/Engine/Core/SyncTracker.ts";
import {
	PhysBodyType,
} from "../../../../Core/Source/Workers/Common/CommonEnums.ts";
import type { WorldInstanceContext, WorldInstancePreparer } from "./Index.ts";

type StaticBody = SpawnBodyArgs & { bodyType: PhysBodyType.Static };

/**
 * Prepare collision that must exist before ECS activation. The resolver
 * supplies version-1 world-space bodies with IDs reserved for that instance
 * generation. Catalog placements retain that basis until their own schema
 * migration.
 */
export function CreateWorldCollisionPreparer(
	physics: Pick<
		PhysicsService,
		"Failed" | "SpawnLegacyBody" | "RemoveBody" | "Sync"
	>,
	resolveBodies: ( context: WorldInstanceContext ) => readonly StaticBody[],
): WorldInstancePreparer {
	const sync = async () => {
		if ( !await WithTimeout( physics.Sync(), 10_000 ) ) {
			throw new Error(
				"World collision physics did not acknowledge commands",
			);
		}
	};

	return async ( context ) => {
		const bodies = resolveBodies( context );

		if ( bodies.length === 0 ) {
			return { release() {
			} };
		}
		const ids = new Set( bodies.map( ( { entityId } ) => entityId ) );

		if ( ids.size !== bodies.length ) {
			throw new Error( "World collision contains duplicate body IDs" );
		}
		const owned: number[] = [];

		if ( bodies.some(
			( { bodyType } ) => bodyType !== PhysBodyType.Static,
		) ) {
			throw new Error( "World collision requires static bodies" );
		}
		const release = async () => {
			while ( owned.length > 0 ) {
				physics.RemoveBody( owned.at( -1 )! );
				owned.pop();
			}
			await sync();
		};

		try {
			if ( physics.Failed ) {
				throw new Error( "World collision physics is unavailable" );
			}
			for ( const body of bodies ) {
				context.signal.throwIfAborted();
				owned.push( body.entityId );
				physics.SpawnLegacyBody( body );
			}
			await sync();
			if ( physics.Failed ) {
				throw new Error(
					"World collision physics failed during preparation",
				);
			}
			context.signal.throwIfAborted();
		} catch ( error ) {
			if ( owned.length > 0 ) {
				try {
					await release();
				} catch ( releaseError ) {
					throw new AggregateError(
						[error, releaseError],
						"World collision preparation cleanup failed",
					);
				}
			}
			throw error;
		}
		return { release };
	};
}
