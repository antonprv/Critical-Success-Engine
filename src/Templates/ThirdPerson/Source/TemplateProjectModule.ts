// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { CameraDistance } from "./Scripts/CameraDistance";
import { DistanceHud } from "./Scripts/DistanceHud";
import { CSharpComponent } from "@cse/core/Engine/Components/CSharp";
import { CameraComponent } from "@cse/core/Engine/Components/Camera/CameraComponent";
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
		engine.Scenes.RegisterMapComponent( "CameraComponent", CameraComponent );
		engine.Scenes.RegisterMapComponent( "CameraDistance", CameraDistance );
		engine.Scenes.RegisterMapComponent( "DistanceHud", DistanceHud );
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "MeshRenderer", MeshRenderer );
		engine.Scenes.RegisterMapComponent( "MoverComponent", MoverComponent );
		engine.Scenes.RegisterMapComponent( "StaticBody", StaticBody );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
