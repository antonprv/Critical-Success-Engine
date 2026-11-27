// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameInstaller } from "./GameInstaller";
import { Coin, FallRespawn, GameRules } from "./Scripts/CoinHunt";
import { HudText, PlatformMover, Spinner } from "@cse/core/Engine/Gameplay/Scripts";

export default class TemplateProjectModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "Coin", Coin );
		engine.Scenes.RegisterMapComponent( "FallRespawn", FallRespawn );
		engine.Scenes.RegisterMapComponent( "GameRules", GameRules );
		engine.Scenes.RegisterMapComponent( "HudText", HudText );
		engine.Scenes.RegisterMapComponent( "PlatformMover", PlatformMover );
		engine.Scenes.RegisterMapComponent( "Spinner", Spinner );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new GameInstaller() );
	}
}
