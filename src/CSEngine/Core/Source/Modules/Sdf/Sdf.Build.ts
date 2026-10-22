// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The Sdf engine module's build rules (ModuleRules.ts): engine modules name
// each other ("Engine" is the core here). CSRender: the world is drawn by it
// (it replaces the Babylon renderer).

import type { ModuleRules } from "@cse/core/build";

export default {
	PublicDependencies: [ "Engine", "Physics", "CSRender" ],
} satisfies ModuleRules;
