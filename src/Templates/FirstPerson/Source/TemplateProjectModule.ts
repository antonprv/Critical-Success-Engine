// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { CSGameInstaller } from "./GameInstaller";
import { CFpsHud } from "./Scripts/FpsHud";
import { CShooter } from "./Scripts/Shooter";
import { CViewSettings } from "./Scripts/ViewSettings";

export default class FirstPersonGameModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "FpsHud", CFpsHud );
		engine.Scenes.RegisterMapComponent( "Shooter", CShooter, {
			Icon: "gps_fixed", Subsystem: "gameplay",
		} );
		engine.Scenes.RegisterMapComponent( "ViewSettings", CViewSettings );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new CSGameInstaller() );
	}
}


export { FirstPersonGameModule };

/** @deprecated Use FirstPersonGameModule. */
export { FirstPersonGameModule as TemplateProjectModule };
