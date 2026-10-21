// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Installer, type ContainerBuilder } from "@cse/di";
import { IScriptBridge } from "@cse/scripting";
import type { EngineContext } from "../../Engine/Core/EngineContext";

/**
 * The CSharpScripting module's bindings: calls into C# (contracts of
 * .contract files: @FromCSharp, `Bind( C ).FromCSharp()`) go through the
 * bridge of the project's C# scripts. Only in a build with the module (its
 * game logic part brings it).
 */
export class CSharpScriptingInstaller extends Installer<EngineContext> {
	public InstallBindings(
		builder: ContainerBuilder,
		engine: EngineContext,
	): void {
		builder.Bind( IScriptBridge ).FromFactory( () => {
			if ( !engine.Scripts ) {
				throw new Error(
					"The project's C# scripts are not loaded (no .csproj, or "
						+ "it failed to build or load)",
				);
			}
			return engine.Scripts.Bridge;
		} )
			.AsTransient();
	}
}
