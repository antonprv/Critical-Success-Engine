// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type EngineModule from "../../Engine/EngineModule";
import { CSharpComponent } from "../../Engine/Components/CSharp";
import { Module, CSModuleManager } from "../../Engine/Modules/ModuleManager";

/**
 * The CSharpScripting module of the engine: components written in C# (the
 * project's .csproj built to WASM, run next to the game logic). A project
 * without it has none of its code, workers or files: its parts are loaded only
 * behind the build's CSharpScripting flag (ModuleRules.ts). This class marks it
 * loaded in every thread.
 */
export default class CSharpScriptingModule extends Module {
	public override StartupModule(): void {
		const { Scenes } = CSModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			CSharpComponent: {
				Type: CSharpComponent, Icon: "code", Subsystem: "custom",
			},
		} as const ) ) {
			Scenes.RegisterMapComponent( name, component.Type, {
				Icon: component.Icon,
				Subsystem: component.Subsystem,
			} );
		}
	}

	public override SupportsDynamicReloading(): boolean {
		return false;
	}
}

export { CSharpScriptingModule };

/** @deprecated Use CSharpScriptingModule. */
export { CSharpScriptingModule as CSCSharpScriptingModule };
