// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CComponent, type TComponentConstructor } from "../Core/Component";
import type { CSModuleManager } from "../Modules/ModuleManager";
import type { CSSceneRegistry } from "./SceneRegistry";

export interface FScriptComponentLoader {
	Name: string;
	Module: string;
	Load: () => Promise<unknown>;
}

export async function RegisterScriptComponents(
	scenes: CSSceneRegistry, modules: Pick<CSModuleManager, "IsModuleLoaded">,
	entries: readonly FScriptComponentLoader[],
): Promise<void> {
	for ( const entry of entries ) {
		if ( !modules.IsModuleLoaded( entry.Module ) ) {
			continue;
		}
		const constructor = await entry.Load();

		if ( typeof constructor !== "function"
			|| !( constructor.prototype instanceof CComponent ) ) {
			throw new Error(
				"Invalid generated component "
					+ entry.Name
					+ " in "
					+ entry.Module,
			);
		}
		// Add the generated source name without removing existing authored
		// aliases.
		scenes.RegisterMapComponent(
			entry.Name,
			constructor as TComponentConstructor,
		);
	}
}
