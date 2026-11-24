import type { SceneManager } from "../../../../Core/Source/Engine/Scenes/SceneManager";
import type { PrepareTransition, TransitionEndpoint } from "./Index.ts";

export interface PlayerSceneState<T> {
	/** Capture detached state while the source scene is still loaded. */
	Capture( actorId: string, source: TransitionEndpoint ): T;
	/** Apply saved state to the actor at the destination anchor. */
	Restore( actorId: string, destination: TransitionEndpoint, state: T ): void;
}

/** Maps authored endpoints to scenes for the single-player linear profile. */
export function PreparePlayerSceneTransition<T>(
	scenes: Pick<SceneManager, "CurrentSceneId" | "IsLoading" | "TryLoad">,
	sceneFor: ( endpoint: TransitionEndpoint ) => string | undefined,
	state?: PlayerSceneState<T>,
	canDepart?: ( actorId: string, source: TransitionEndpoint ) => boolean,
): PrepareTransition {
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
				const restore = state && (() => {
					const snapshot = state.Capture( actorId, link.From );
					return () => state.Restore( actorId, link.To, snapshot );
				})();
				if ( !(await scenes.TryLoad( destination )) ) {
					throw new Error( `Could not load destination scene "${ destination }"` );
				}
				if ( restore ) {
					if ( scenes.IsLoading || scenes.CurrentSceneId !== destination ) {
						throw new Error( `Destination scene changed for transition "${ link.Id }"` );
					}
					restore();
				}
			},
		};
	};
}
