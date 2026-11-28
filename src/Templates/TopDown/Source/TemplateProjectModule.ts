// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { CSGameInstaller } from "./GameInstaller";
import { PadCounter, VisitPad } from "./Scripts/Pads";
import { TopDownCameraSetup } from "./Scripts/TopDownCameraSetup";

export default class TopDownGameModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "PadCounter", PadCounter );
		engine.Scenes.RegisterMapComponent(
			"TopDownCameraSetup",
			TopDownCameraSetup,
		);
		engine.Scenes.RegisterMapComponent( "VisitPad", VisitPad );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new CSGameInstaller() );
	}
}


/** @deprecated Use TopDownGameModule. */
export { TopDownGameModule };

/** @deprecated Use TopDownGameModule. */
export { TopDownGameModule as TemplateProjectModule };
