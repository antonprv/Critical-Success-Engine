// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Registers components used by the PerfSuite maps and installs the UI plugin.

import type EngineModule from "@cse/core/Engine/EngineModule";
import { GameModule, CSModuleManager } from "@cse/core/modules";
import { GameUiInstaller } from "@cse/ui/game";
import { CSInstaller, type CSContainerBuilder } from "@cse/di";
import { CBallGun } from "./Scripts/BallGun";
import { CFlyover } from "./Scripts/Flyover";
import { CInteropLoad } from "./Scripts/Interop";
import { COrbit } from "./Scripts/Orbit";
import { CSdfCannon } from "./Scripts/SdfCannon";
import { CSdfDigger } from "./Scripts/SdfDigger";
import { CShuttle } from "./Scripts/Shuttle";
import { CSpin } from "./Scripts/Spin";
import { CSplatGun } from "./Scripts/SplatGun";
import { CUiLoad } from "./Scripts/UiLoad";

class CSPerfInstaller extends CSInstaller {
	public InstallBindings( builder: CSContainerBuilder ): void {
		builder.Install( new GameUiInstaller() );
	}
}

export default class PerfSuiteModule extends GameModule {
	public override StartupModule(): void {
		const engine = CSModuleManager.Get()
			.GetModuleChecked<EngineModule>( "Engine" );

		for ( const [name, component] of Object.entries( {
			BallGun: CBallGun,
			Flyover: CFlyover,
			InteropLoad: CInteropLoad,
			Orbit: COrbit,
			SdfCannon: CSdfCannon,
			SdfDigger: CSdfDigger,
			Shuttle: CShuttle,
			Spin: CSpin,
			SplatGun: CSplatGun,
			UiLoad: CUiLoad,
		} ) ) {
			engine.Scenes.RegisterMapComponent( name, component );
		}
		engine.Installers.push( new CSPerfInstaller() );
	}
}
