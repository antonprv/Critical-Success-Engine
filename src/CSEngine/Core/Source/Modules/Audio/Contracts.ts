// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Contract } from "@cse/di";
import type { TPublicOf } from "../../Engine/DI/Contracts";
import { MissingModuleMessage } from "../../Engine/Modules/MissingModule";
import type { CSAudioService } from "../../Engine/Services/AudioService";

// The Audio module's contracts: a project whose rules files don't name
// the module can't import them (the build says so), and nothing is bound to
// them in its game.

/** Sound (AudioService). */
export type IAudioSubsystem = TPublicOf<CSAudioService>;
export const IAudioSubsystem = Contract<IAudioSubsystem>(
	"IAudioSubsystem",
	MissingModuleMessage( "Audio", "IAudioSubsystem" ),
);
