import type { SceneManager } from "../../../../Core/Source/Engine/Scenes/SceneManager";
import type { PrepareTransition, TransitionEndpoint } from "./Index.ts";

/** Maps authored endpoints to scenes for the single-player linear profile. */
export function PreparePlayerSceneTransition(
	scenes: Pick<SceneManager, "CurrentSceneId" | "IsLoading" | "TryLoad">,
	sceneFor: ( endpoint: TransitionEndpoint ) => string | undefined,
): PrepareTransition {
	return ( _, link, signal ) => {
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
				if ( !(await scenes.TryLoad( destination )) ) {
					throw new Error( `Could not load destination scene "${ destination }"` );
				}
			},
		};
	};
}
