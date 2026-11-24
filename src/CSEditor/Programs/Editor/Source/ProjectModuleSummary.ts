import type { ProjectRulesOf } from "../../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import { CoreModuleName } from "../../../../CSEngine/Core/Source/Engine/Modules/ModuleRules.ts";

export interface ProjectModuleSummary {
	Required: string[];
	Direct: string[];
	Indirect: string[];
}

export interface EditorProjectModules {
	EngineModules?: readonly string[];
	ModuleSummary?: ProjectModuleSummary;
	ModuleRulesError?: string;
	ModuleRuleFiles?: readonly string[];
}

export function SummarizeProjectModules(rules: ProjectRulesOf): ProjectModuleSummary {
	const declared = new Set(
		[...rules.Project.values()].flatMap(({ Public, Private }) => [...Public, ...Private]),
	);
	const summary: ProjectModuleSummary = { Required: [], Direct: [], Indirect: [] };
	for (const module of rules.EnabledEngine) {
		if (module === CoreModuleName || module === "CSRender") summary.Required.push(module);
		else if (declared.has(module)) summary.Direct.push(module);
		else summary.Indirect.push(module);
	}
	return summary;
}
