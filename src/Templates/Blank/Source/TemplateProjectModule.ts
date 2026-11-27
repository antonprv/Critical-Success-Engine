// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { CSGameModule, CSModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { LandingToast } from "./Scripts/LandingToast";

export default class TemplateProjectModule extends CSGameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "LandingToast", LandingToast );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
