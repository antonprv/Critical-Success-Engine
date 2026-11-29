// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { CSGameInstaller } from "./GameInstaller";
import { CCameraDistance } from "./Scripts/CameraDistance";
import { CDistanceHud } from "./Scripts/DistanceHud";

export default class ThirdPersonGameModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "CameraDistance", CCameraDistance );
		engine.Scenes.RegisterMapComponent( "DistanceHud", CDistanceHud );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new CSGameInstaller() );
	}
}


/** @deprecated Use ThirdPersonGameModule. */
export { ThirdPersonGameModule };

/** @deprecated Use ThirdPersonGameModule. */
export { ThirdPersonGameModule as TemplateProjectModule };
