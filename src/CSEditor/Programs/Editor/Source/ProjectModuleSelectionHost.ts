import { dirname, relative, resolve } from "node:path";
import { EngineModuleEntries, ProjectRules } from "../../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import { CSharpProjectIn, ResolveProject } from "../../../../CSEngine/Core/BuildTools/ProjectResolution.ts";
import { RulesFileOf, RulesTargetOf } from "../../../../CSEngine/Core/BuildTools/ModuleRulesFiles.ts";
import { CoreModuleName } from "../../../../CSEngine/Core/Source/Engine/Modules/ModuleRules.ts";
import { ReadProjectText, WriteProjectText } from "../../../Modules/ContentBrowser/Source/ProjectStore.ts";
import { ReadModuleSelection, UpdateModuleSelection } from "./ProjectModuleSelection.ts";

export interface ModuleSelection {
	Path: string;
	Expected: string;
	Choices: { Name: string; Direct: boolean; Required: boolean }[];
}

const useCode = { Error: "Open the module rules in Code to edit this project.", Code: "denied" } as const;

export async function ReadProjectModuleSelection(file: string | undefined, plugins: string[]): Promise<ModuleSelection | typeof useCode> {
	if (!file) return useCode;
	try {
		const project = ResolveProject(file, { Registry: "", Default: "" });
		const runtime = project.Project.Modules.filter((module) => module.Type === "Runtime");
		const primary = runtime.find((module) => module.Primary) ?? (runtime.length === 1 ? runtime[0] : undefined);
		if (!primary) return useCode;
		const Path = relative(project.Directory, resolve(project.Directory,
			primary.Rules ?? RulesFileOf(primary.Name, primary.Entry))).replaceAll("\\", "/");
		if (!Path.startsWith("Source/")) return useCode;
		const Expected = ReadProjectText(project.Directory, Path);
		const selection = Expected === null ? undefined : ReadModuleSelection(Expected);
		if (!selection || Expected === null) return useCode;
		const rules = await ProjectRules(project, plugins, RulesTargetOf("development"));
		const hasCSharp = CSharpProjectIn(project.Directory) !== null;
		return {
			Path, Expected,
			Choices: EngineModuleEntries.filter(({ Name }) => Name !== CoreModuleName && Name !== "CSRender").map(({ Name }) => ({
				Name,
				Direct: selection.Private.includes(Name),
				Required: (hasCSharp && Name === "CSharpScripting") || selection.Public.includes(Name)
					|| (rules.EnabledEngine.includes(Name) && !selection.Private.includes(Name)),
			})),
		};
	} catch {
		return useCode;
	}
}

export async function WriteProjectModuleSelection(file: string | undefined, plugins: string[], body: Record<string, unknown>) {
	const selection = await ReadProjectModuleSelection(file, plugins);
	if ("Error" in selection || !file) return useCode;
	if (body.Path !== selection.Path || body.Expected !== selection.Expected) {
		return { Error: "The rules changed on disk. Reopen Select modules before saving.", Code: "conflict" } as const;
	}
	if (!Array.isArray(body.Selected) || body.Selected.some((name) => typeof name !== "string")) return useCode;
	const changeable = selection.Choices.filter(({ Required }) => !Required).map(({ Name }) => Name);
	const next = UpdateModuleSelection(selection.Expected, [...new Set<string>(body.Selected)], changeable);
	if (next === undefined) return useCode;
	return WriteProjectText(dirname(file), selection.Path, next, selection.Expected);
}
