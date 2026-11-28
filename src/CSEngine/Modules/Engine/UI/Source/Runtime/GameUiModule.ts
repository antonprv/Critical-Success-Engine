// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSModule, CSModuleManager } from "@cse/core/modules";
import { Contract, CSInstaller, type CSContainerBuilder } from "@cse/di";
import { GameUi, type IUiChannels } from "./GameUi";

export { CSGameUi, GameUi, UiChannel } from "./GameUi";
export { CSLoadingScreen, LoadingScreen, type FLoadingScreenParts, type LoadingScreenParts } from "./LoadingScreen";

/** The UI plugin's game-thread module: it gives game scripts their GameUi (through GetGameUi). */
export default class CSGameUiModule extends CSModule {
	public Ui!: GameUi;

	public override StartupModule(): void {
		this.Ui = new GameUi(CSModuleManager.Get().GetModuleChecked<CSModule & { Channels: IUiChannels; }>("Engine").Channels);
	}
}

/** The game's UI: show documents by their manifest Id, change their widgets, hear their events. */
export function GetGameUi(): GameUi {
	return CSModuleManager.Get().GetModuleChecked<CSGameUiModule>("UIGame").Ui;
}

/** The game's UI as a contract: `@Inject( IGameUi ) private readonly _ui!: IGameUi;` in a component. */
export type IGameUi = { [K in keyof GameUi]: GameUi[K] };
export const IGameUi = Contract<IGameUi>("IGameUi");

/** Binds IGameUi to the UI plugin's GameUi: a game's installer installs it next to the engine's. */
export class CSGameUiInstaller extends CSInstaller {
	public InstallBindings(builder: CSContainerBuilder): void {
		builder.Bind(IGameUi).FromFactory(() => GetGameUi()).AsSingle();
	}
}

export { CSGameUiInstaller as GameUiInstaller };
export { CSGameUiModule as GameUiModule };
