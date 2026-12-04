// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CComponent, type TComponentConstructor } from "../Core/Component";
import { DefaultComponentDisplayName } from "../Core/ComponentNames";
import type { CSModuleManager } from "../Modules/ModuleManager";
import type { CSSceneRegistry } from "./SceneRegistry";

export interface FScriptComponentLoader {
	Name: string;
	Module: string;
	ScriptAliases?: readonly string[];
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
		// Preserve the original serialized display key even after ShowAs
		// changes the label. Manual registrations remain intact.
		for ( const key of new Set( [
			entry.Name, DefaultComponentDisplayName( entry.Name ),
		] ) ) {
			scenes.RegisterMapComponent(
				key, constructor as TComponentConstructor,
			);
		}
		for ( const alias of entry.ScriptAliases ?? [] ) {
			scenes.RegisterMapComponentAlias(
				alias, constructor as TComponentConstructor,
			);
		}
	}
}
