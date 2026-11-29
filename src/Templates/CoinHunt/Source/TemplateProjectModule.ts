// The primary game module of TemplateProject: the engine loads it at startup
// (see TemplateProject.cseproject). It registers the component constructors
// used by authored maps and the game's DI installer.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { CSGameInstaller } from "./GameInstaller";
import { CCoin, CFallRespawn, CGameRules } from "./Scripts/CoinHunt";

export default class CoinHuntGameModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<EngineModule>(
			"Engine",
		);
		engine.Scenes.RegisterMapComponent( "Coin", CCoin );
		engine.Scenes.RegisterMapComponent( "FallRespawn", CFallRespawn );
		engine.Scenes.RegisterMapComponent( "GameRules", CGameRules );
		// the game's DI entry point (its components' @Inject fields)
		engine.Installers.push( new CSGameInstaller() );
	}
}


/** @deprecated Use CoinHuntGameModule. */
export { CoinHuntGameModule };

/** @deprecated Use CoinHuntGameModule. */
export { CoinHuntGameModule as TemplateProjectModule };
