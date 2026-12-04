import type { FBuildProjectRules } from "../../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import type { FCseProject } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectDescriptor.ts";
import { CoreModuleName } from "../../../../CSEngine/Core/Source/Engine/Modules/ModuleRules.ts";

export interface FProjectModuleSummary {
	Required: string[];
	Direct: string[];
	Indirect: string[];
}

export interface FEditorProjectModules {
	Kind?: "Game" | "Program";
	EngineModules?: readonly string[];
	ModuleSummary?: FProjectModuleSummary;
	ModuleRulesError?: string;
	ComponentCatalogError?: string;
	ModuleRuleFiles?: readonly string[];
}

export function ProjectKindOf(project: FCseProject): "Game" | "Program" {
	return project.Kind === "Program" ? "Program" : "Game";
}

export function SummarizeProjectModules(rules: FBuildProjectRules): FProjectModuleSummary {
	const declared = new Set(
		[...rules.Project.values()].flatMap(({ Public, Private }) => [...Public, ...Private]),
	);
	const summary: FProjectModuleSummary = { Required: [], Direct: [], Indirect: [] };
	for (const module of rules.EnabledEngine) {
		if (module === CoreModuleName || module === "CSRender") summary.Required.push(module);
		else if (declared.has(module)) summary.Direct.push(module);
		else summary.Indirect.push(module);
	}
	return summary;
}

/** @deprecated Use FProjectModuleSummary. */
export type { FProjectModuleSummary as ProjectModuleSummary };

/** @deprecated Use FEditorProjectModules. */
export type { FEditorProjectModules as EditorProjectModules };
