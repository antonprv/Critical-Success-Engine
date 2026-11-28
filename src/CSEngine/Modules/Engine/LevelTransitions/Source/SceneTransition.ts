import type { CSSceneManager } from "../../../../Core/Source/Engine/Scenes/SceneManager";
import type { CSTransform } from "../../../../Core/Source/Engine/Core/Transform";
import { FVec3 } from "../../../../Core/Source/Engine/Math/Vec3";
import { LegacyToBlenderVector } from "../../../../Core/Source/Engine/Math/WorldBasis";
import type { FLevelSource } from "../../WorldData/Source/Index.ts";
import type { IPreparedTransition, PrepareTransition, FTransitionEndpoint } from "./Index.ts";

export interface IPlayerSceneState<T> {
	/** Capture detached state while the source scene is still loaded. */
	Capture( actorId: string, source: FTransitionEndpoint ): T | Promise<T>;
	/** Apply saved state to the actor at the destination anchor. */
	Restore( actorId: string, destination: FTransitionEndpoint, state: T ): void;
}

/** Connect location-file anchors to the player's Blender world transform. */
export function PrepareAnchoredPlayerSceneTransition(
	scenes: Parameters<typeof PreparePlayerSceneTransition>[0],
	levels: readonly FLevelSource[],
	findPlayer: ( actorId: string ) => Pick<CSTransform, "Position" | "Teleport"> | undefined,
	canArrive?: (
		actorId: string, destination: FTransitionEndpoint,
		position: readonly [number, number, number],
		signal: AbortSignal,
	) => boolean | Promise<boolean>,
): PrepareTransition {
	const reservations = new Set<string>();
	const findAnchor = ( endpoint: FTransitionEndpoint ) => {
		const level = levels.find( level => level.id === endpoint.LocationId );
		const anchor = level?.anchors?.find( anchor => anchor.id === endpoint.AnchorId );
		if ( !anchor ) return undefined;

		const position = level?.version === 1
			? LegacyToBlenderVector( anchor.position ) : anchor.position;
		return { position: FVec3.FromTuple( position ), radius: anchor.radius };
	};

	return ( actorId, link, signal ) => {
		signal.throwIfAborted();
		const departure = findAnchor( link.From );
		const arrival = findAnchor( link.To );
		if ( !departure || !arrival ) {
			throw new Error( `Missing anchor for transition "${ link.Id }"` );
		}
		const key = JSON.stringify( [link.To.LocationId, link.To.AnchorId] );
		let reserved = false;
		let finished = false;
		const prepared = PreparePlayerSceneTransition(
			scenes, endpoint => endpoint.LocationId,
			{
				Capture: async id => {
					if ( reservations.has( key ) ) {
						throw new Error( `Arrival reserved for transition "${ link.Id }"` );
					}
					reservations.add( key );
					reserved = true;
					if ( canArrive && !await canArrive(
						id, link.To, arrival.position.ToTuple(), signal,
					) ) {
						throw new Error( `Arrival blocked for transition "${ link.Id }"` );
					}
					return arrival.position;
				},
				Restore: ( id, _endpoint, position ) => {
					const player = findPlayer( id );
					if ( !player ) throw new Error( `Missing destination player "${ id }"` );
					player.Teleport( position );
				},
			},
			id => {
				const position = findPlayer( id )?.Position;
				return position !== undefined && Math.hypot(
					position.X - departure.position.X,
					position.Y - departure.position.Y,
					position.Z - departure.position.Z,
				) <= departure.radius;
			},
		)( actorId, link, signal );
		return {
			Cancel() {
				finished = true;
				return prepared.Cancel();
			},
			async Commit() {
				if ( finished ) throw new Error( "Transition already finalized" );
				finished = true;
				try {
					await prepared.Commit();
				} finally {
					if ( reserved ) reservations.delete( key );
				}
			},
		};
	};
}

/** Maps authored endpoints to scenes for the single-player linear profile. */
export function PreparePlayerSceneTransition<T>(
	scenes: Pick<CSSceneManager, "CurrentSceneId" | "IsLoading" | "TryLoad">,
	sceneFor: ( endpoint: FTransitionEndpoint ) => string | undefined,
	state?: IPlayerSceneState<T>,
	canDepart?: ( actorId: string, source: FTransitionEndpoint ) => boolean,
): ( ...args: Parameters<PrepareTransition> ) => IPreparedTransition {
	return ( actorId, link, signal ) => {
		signal.throwIfAborted();
		const source = sceneFor( link.From );
		const destination = sceneFor( link.To );
		if ( !source || !destination ) {
			throw new Error( `Unmapped endpoints for transition "${ link.Id }"` );
		}
		return {
			Cancel() {},
			async Commit() {
				if ( scenes.IsLoading || scenes.CurrentSceneId !== source ) {
					throw new Error( `Source scene changed for transition "${ link.Id }"` );
				}
				if ( canDepart && !canDepart( actorId, link.From ) ) {
					throw new Error( `Departure rejected for transition "${ link.Id }"` );
				}
				const captured = state && { state, value: await state.Capture( actorId, link.From ) };
				signal.throwIfAborted();
				if ( scenes.IsLoading || scenes.CurrentSceneId !== source ) {
					throw new Error( `Source scene changed for transition "${ link.Id }"` );
				}
				if ( !(await scenes.TryLoad( destination )) ) {
					throw new Error( `Could not load destination scene "${ destination }"` );
				}
				if ( captured ) {
					if ( scenes.IsLoading || scenes.CurrentSceneId !== destination ) {
						throw new Error( `Destination scene changed for transition "${ link.Id }"` );
					}
					captured.state.Restore( actorId, link.To, captured.value );
				}
			},
		};
	};
}

/** @deprecated Use IPlayerSceneState. */
export type { IPlayerSceneState as PlayerSceneState };
