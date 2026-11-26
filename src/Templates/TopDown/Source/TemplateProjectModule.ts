// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { PadCounter, VisitPad } from "./Scripts/Pads";
import { TopDownCameraSetup } from "./Scripts/TopDownCameraSetup";
import { CSharpComponent } from "@cse/core/Engine/Components/CSharp";
import { StrategyCamera } from "@cse/core/Engine/Components/Camera/StrategyCamera";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { MoverComponent } from "@cse/core/Engine/Components/Mover/MoverComponent";
import { StaticBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { HudText } from "@cse/core/Engine/Gameplay/Scripts";

export default class TemplateProjectModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "CSharpComponent", CSharpComponent );
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "MeshRenderer", MeshRenderer );
		engine.Scenes.RegisterMapComponent( "MoverComponent", MoverComponent );
		engine.Scenes.RegisterMapComponent( "PadCounter", PadCounter );
		engine.Scenes.RegisterMapComponent( "StaticBody", StaticBody );
		engine.Scenes.RegisterMapComponent( "StrategyCamera", StrategyCamera );
		engine.Scenes.RegisterMapComponent( "TopDownCameraSetup", TopDownCameraSetup );
		engine.Scenes.RegisterMapComponent( "VisitPad", VisitPad );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
