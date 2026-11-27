// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { PadCounter, VisitPad } from "./Scripts/Pads";
import { TopDownCameraSetup } from "./Scripts/TopDownCameraSetup";
import { HudText } from "@cse/core/Engine/Gameplay/Scripts";

export default class TemplateProjectModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "PadCounter", PadCounter );
		engine.Scenes.RegisterMapComponent( "TopDownCameraSetup", TopDownCameraSetup );
		engine.Scenes.RegisterMapComponent( "VisitPad", VisitPad );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
