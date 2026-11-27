// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The UIGame module's build rules (@cse/core/build): it gives game scripts the UI (GetGameUi), in the game logic worker, on
// top of the engine.

import type { FModuleRules } from "@cse/core/build";

export default {
	PublicDependencies: [ "Engine" ],
} satisfies FModuleRules;
