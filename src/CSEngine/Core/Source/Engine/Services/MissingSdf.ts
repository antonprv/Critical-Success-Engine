// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { SdfSceneDescriptor } from "@cse/sdf";
import { Task } from "@cse/task";
import {
	MissingModule,
	MissingModuleMessage,
} from "../Modules/MissingModule";
import type { SdfService } from "./SdfService";

/**
 * `this.Engine.Sdf` in a build without the Sdf module: the engine's frame
 * and a scene without an SDF world go on as without an SDF worker; a scene
 * with one, or a script's edit or question, says the module is missing.
 */
export function MissingSdf(): SdfService {
	return MissingModule<SdfService>( "Sdf", {
		Loaded: true,
		LoadError: null,
		Load: ( scene: SdfSceneDescriptor | null ): void => {
			if ( scene !== null ) {
				throw new Error(
					MissingModuleMessage( "Sdf", "The scene's SDF world" ),
				);
			}
		},
		WhenMeshed: () => Task.CompletedTask,
		TickLoading: () => undefined,
		Tick: () => undefined,
		SetFramePaused: ( _paused, request ) => request?.Ready(),
		TakeDynamic: () => null,
	} );
}
