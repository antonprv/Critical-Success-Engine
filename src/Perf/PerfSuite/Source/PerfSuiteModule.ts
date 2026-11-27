// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Registers components used by the PerfSuite maps and installs the UI plugin.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, ModuleManager } from "@cse/core/modules";
import { GameUiInstaller } from "@cse/ui/game";
import { CSInstaller, type CSContainerBuilder } from "@cse/di";
import { Light } from "@cse/core/Engine/Components/Light";
import { BallGun } from "./Scripts/BallGun";
import { Flyover } from "./Scripts/Flyover";
import { InteropLoad } from "./Scripts/Interop";
import { Orbit } from "./Scripts/Orbit";
import { SdfCannon } from "./Scripts/SdfCannon";
import { SdfDigger } from "./Scripts/SdfDigger";
import { Shuttle } from "./Scripts/Shuttle";
import { Spin } from "./Scripts/Spin";
import { SplatGun } from "./Scripts/SplatGun";
import { UiLoad } from "./Scripts/UiLoad";

class PerfInstaller extends CSInstaller {
	public InstallBindings( builder: CSContainerBuilder ): void {
		builder.Install( new GameUiInstaller() );
	}
}

export default class PerfSuiteModule extends GameModule {
	public override StartupModule(): void {
		const engine = ModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			BallGun,
			Flyover,
			InteropLoad,
			Light,
			Orbit,
			SdfCannon,
			SdfDigger,
			Shuttle,
			Spin,
			SplatGun,
			UiLoad,
		} ) ) {
			engine.Scenes.RegisterMapComponent( name, component );
		}
		engine.Installers.push( new PerfInstaller() );
	}
}
