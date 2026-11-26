// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { FpsHud } from "./Scripts/FpsHud";
import { ViewSettings } from "./Scripts/ViewSettings";
import { CSharpComponent } from "@cse/core/Engine/Components/CSharp";
import { CameraComponent } from "@cse/core/Engine/Components/Camera/CameraComponent";
import { Follower } from "@cse/core/Engine/Components/Follower";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { MoverComponent } from "@cse/core/Engine/Components/Mover/MoverComponent";
import { KinematicBody, RigidBody, StaticBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { HudText, PlatformMover, Shooter, TriggerZone } from "@cse/core/Engine/Gameplay/Scripts";

export default class TemplateProjectModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "CSharpComponent", CSharpComponent );
		engine.Scenes.RegisterMapComponent( "CameraComponent", CameraComponent );
		engine.Scenes.RegisterMapComponent( "Follower", Follower );
		engine.Scenes.RegisterMapComponent( "FpsHud", FpsHud );
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "KinematicBody", KinematicBody );
		engine.Scenes.RegisterMapComponent( "MeshRenderer", MeshRenderer );
		engine.Scenes.RegisterMapComponent( "MoverComponent", MoverComponent );
		engine.Scenes.RegisterMapComponent( "PlatformMover", PlatformMover );
		engine.Scenes.RegisterMapComponent( "RigidBody", RigidBody );
		engine.Scenes.RegisterMapComponent( "Shooter", Shooter );
		engine.Scenes.RegisterMapComponent( "StaticBody", StaticBody );
		engine.Scenes.RegisterMapComponent( "TriggerZone", TriggerZone );
		engine.Scenes.RegisterMapComponent( "ViewSettings", ViewSettings );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
