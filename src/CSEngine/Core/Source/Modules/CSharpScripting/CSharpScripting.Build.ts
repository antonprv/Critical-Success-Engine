// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The CSharpScripting engine module's build rules (ModuleRules.ts): engine
// modules name each other ("Engine" is the core here).

import type { FModuleRules } from "@cse/core/build";

export default {
	PublicDependencies: [ "Engine" ],
} satisfies FModuleRules;
