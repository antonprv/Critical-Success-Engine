// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSdfSceneDescriptor } from "@cse/sdf";
import { CSTask } from "@cse/task";
import {
	MissingModule,
	MissingModuleMessage,
} from "../Modules/MissingModule";
import type { CSSdfService } from "./SdfService";

/**
 * `this.Engine.Sdf` in a build without the Sdf module: the engine's frame
 * and a scene without an SDF world go on as without an SDF worker; a scene
 * with one, or a script's edit or question, says the module is missing.
 */
export function MissingSdf(): CSSdfService {
	return MissingModule<CSSdfService>( "Sdf", {
		Loaded: true,
		LoadError: null,
		Load: ( scene: FSdfSceneDescriptor | null ): void => {
			if ( scene !== null ) {
				throw new Error(
					MissingModuleMessage( "Sdf", "The scene's SDF world" ),
				);
			}
		},
		WhenMeshed: () => CSTask.CompletedTask,
		TickLoading: () => undefined,
		Tick: () => undefined,
		SetFramePaused: ( _paused, request ) => request?.Ready(),
		TakeDynamic: () => null,
	} );
}
