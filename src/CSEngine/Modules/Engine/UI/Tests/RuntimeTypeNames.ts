// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ControlsInput, IControlsInput } from "../Source/Runtime/ControlsScreen";
import type { EngineConsole, EnginePage, IEngineConsole, IEnginePage } from "../Source/Runtime/EngineScreens";
import type { FUiCommand, FUiReport, IUiChannels, UiChannels, UiCommand, UiReport } from "../Source/Runtime/GameUi";
import type { FLoadingScreenParts, LoadingScreenParts } from "../Source/Runtime/LoadingScreen";
import type { ITouchPage, TouchPage } from "../Source/Runtime/TouchControls";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Command = Check<Equal<UiCommand, FUiCommand>>;
type Report = Check<Equal<UiReport, FUiReport>>;
type Parts = Check<Equal<LoadingScreenParts, FLoadingScreenParts>>;
type Channels = Check<Equal<UiChannels, IUiChannels>>;
type Input = Check<Equal<ControlsInput, IControlsInput>>;
type Touch = Check<Equal<TouchPage, ITouchPage>>;
type Console = Check<Equal<EngineConsole, IEngineConsole>>;
type Page = Check<Equal<EnginePage, IEnginePage>>;

export type RuntimeTypeNameParity = [Command, Report, Parts, Channels, Input, Touch, Console, Page];
