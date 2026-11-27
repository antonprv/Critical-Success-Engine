// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { FpsHud } from "./Scripts/FpsHud";
import { ViewSettings } from "./Scripts/ViewSettings";
import { HudText, PlatformMover, Shooter, TriggerZone } from "@cse/core/Engine/Gameplay/Scripts";

export default class TemplateProjectModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "FpsHud", FpsHud );
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "PlatformMover", PlatformMover );
		engine.Scenes.RegisterMapComponent( "Shooter", Shooter );
		engine.Scenes.RegisterMapComponent( "TriggerZone", TriggerZone );
		engine.Scenes.RegisterMapComponent( "ViewSettings", ViewSettings );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
