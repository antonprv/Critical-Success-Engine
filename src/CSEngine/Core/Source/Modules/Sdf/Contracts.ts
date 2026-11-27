// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Contract } from "@cse/di";
import type { TPublicOf } from "../../Engine/DI/Contracts";
import { MissingModuleMessage } from "../../Engine/Modules/MissingModule";
import type { CSSdfService } from "../../Engine/Services/SdfService";

// The Sdf module's contracts: a project whose rules files don't name
// the module can't import them (the build says so), and nothing is bound to
// them in its game.

/** The scene's SDF world: edits made in play, questions (SdfService). */
export type ISdfWorld = TPublicOf<CSSdfService>;
export const ISdfWorld = Contract<ISdfWorld>(
	"ISdfWorld",
	MissingModuleMessage( "Sdf", "ISdfWorld" ),
);
