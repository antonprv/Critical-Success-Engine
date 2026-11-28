// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { CSGameInstaller } from "./GameInstaller";
import { Coin, FallRespawn, GameRules } from "./Scripts/CoinHunt";

export default class CoinHuntGameModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "Coin", Coin );
		engine.Scenes.RegisterMapComponent( "FallRespawn", FallRespawn );
		engine.Scenes.RegisterMapComponent( "GameRules", GameRules );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new CSGameInstaller() );
	}
}


/** @deprecated Use CoinHuntGameModule. */
export { CoinHuntGameModule };

/** @deprecated Use CoinHuntGameModule. */
export { CoinHuntGameModule as TemplateProjectModule };
