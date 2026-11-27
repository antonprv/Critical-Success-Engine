// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The UIHost module's build rules (@cse/core/build): it draws the project's UI documents over the game, on the page, on
// top of the engine.

import type { FModuleRules } from "@cse/core/build";

export default {
	PublicDependencies: [ "Engine" ],
} satisfies FModuleRules;
