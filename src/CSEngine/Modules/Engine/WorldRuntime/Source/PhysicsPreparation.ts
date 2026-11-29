import type {
	CSPhysicsService,
	FSpawnBodyArgs,
} from "../../../../Core/Source/Engine/Services/PhysicsService.ts";
import {
	WithTimeout,
} from "../../../../Core/Source/Engine/Core/SyncTracker.ts";
import {
	EPhysBodyType,
} from "../../../../Core/Source/Workers/Common/CommonEnums.ts";
import type { FWorldInstanceContext, IWorldInstancePreparer } from "./Index.ts";

type FWorldStaticBody = FSpawnBodyArgs & { bodyType: EPhysBodyType.Static };

type IWorldCollisionService = Pick<CSPhysicsService, "Failed" | "RemoveBody" | "Sync">;
type IWorldBodyResolver = ( context: FWorldInstanceContext ) => readonly FWorldStaticBody[];

/** Prepare version-1 world-space collision for existing resolvers. */
export function CreateWorldCollisionPreparer(
	physics: IWorldCollisionService & Pick<CSPhysicsService, "SpawnLegacyBody">,
	resolveBodies: IWorldBodyResolver,
): IWorldInstancePreparer {
	return CollisionPreparer( physics, resolveBodies, body => physics.SpawnLegacyBody( body ) );
}

/** Prepare static collision whose resolved poses and shapes use Blender axes. */
export function CreateNativeWorldCollisionPreparer(
	physics: IWorldCollisionService & Pick<CSPhysicsService, "SpawnBody">,
	resolveBodies: IWorldBodyResolver,
): IWorldInstancePreparer {
	return CollisionPreparer( physics, resolveBodies, body => physics.SpawnBody( body ) );
}

function CollisionPreparer(
	physics: IWorldCollisionService, resolveBodies: IWorldBodyResolver, spawn: ( body: FWorldStaticBody ) => void,
): IWorldInstancePreparer {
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
			( { bodyType } ) => bodyType !== EPhysBodyType.Static,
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
				spawn( body );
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
