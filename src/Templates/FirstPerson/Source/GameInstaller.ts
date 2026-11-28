// The game's DI entry point: what its components get through @Inject fields.
// The engine's subsystems (IInputSubsystem, IPhysicsSubsystem, IUiSubsystem,
// IDataStream, IWorld...) are bound by the engine itself; this adds the UI
// plugin's IGameUi and the game's own services. Split it into more installers
// as the game grows: builder.Install( new EnemiesInstaller() ).

import { CSInstaller, type CSContainerBuilder } from "@cse/di";
import type { IEngineContext } from "@cse/core/Engine/Core/EngineContext";
import { GameUiInstaller } from "@cse/ui/game";

export class CSGameInstaller extends CSInstaller<IEngineContext> {
	public InstallBindings( builder: CSContainerBuilder ): void {
		// the UI plugin's GameUi, as IGameUi
		builder.Install( new GameUiInstaller() );
		// the game's own services, by contract:
		// builder.Bind( IScoreBoard ).To( ScoreBoard ).AsSingle();
		// or, implemented in C# (a contract of a .contract file):
		// builder.Bind( IScoreBoard ).FromCSharp();
	}
}


/** @deprecated Use CSGameInstaller. */
export { CSGameInstaller as GameInstaller };
