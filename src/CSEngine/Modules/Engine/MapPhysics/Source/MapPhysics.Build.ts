import type { FModuleRules } from "../../../../Core/Source/Engine/Modules/ModuleRules.ts";

export default {
	PublicDependencies: ["CompiledMaps", "LevelTransitions"],
	PrivateDependencies: ["Physics"],
} satisfies FModuleRules;
