// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSChannelHub } from "../Source/Engine/Core/Channels";
import {
	EModuleLoadingPhase,
	ModuleInterface,
	CSModuleManager,
	EModuleThread,
	EModuleType,
} from "../Source/Engine/Modules/ModuleManager";

/**
 * The UI plugin's game-thread half, loaded for tests that run game code using
 * GetGameUi(): its commands (what the page would do) are collected in
 * UiCommands.
 */
export const UiCommands: unknown[] = [];

class TestEngine extends ModuleInterface {
	public readonly Channels = new CSChannelHub();
}

const modules = CSModuleManager.Get();

if ( !modules.QueryModule( "UIGame" ) ) {
	const descriptor = {
		Type: EModuleType.Runtime,
		LoadingPhase: EModuleLoadingPhase.Default,
		Thread: EModuleThread.Any,
	};
	modules.Register(
		{
			...descriptor,
			Name: "Engine",
			Load: async () => ( { default: TestEngine } ),
		},
	);
	modules.Register(
		{
			...descriptor,
			Name: "UIGame",
			Dependencies: ["Engine"],
			Load: () => import( "@cse/ui/game" ),
		},
	);
	( await modules.LoadModuleChecked<TestEngine>(
		"Engine",
	) ).Channels.Connect( ( _channel, payload ) => UiCommands.push( payload ) );
	await modules.LoadModuleChecked( "UIGame" );
}
