// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The build rules of TemplateProject's game module (as Unreal's
// <Module>.Build.cs): the modules it needs. "Engine" is every module of the
// engine; a rule may depend on the build (`( target ) => ( { ... } )`, with
// target.Platform "Web" or "Desktop", target.Configuration "Dev" or "Prod").

import type { FModuleRules } from "@cse/core/build";

export default {
	PublicDependencies: [ "Engine" ],
} satisfies FModuleRules;
