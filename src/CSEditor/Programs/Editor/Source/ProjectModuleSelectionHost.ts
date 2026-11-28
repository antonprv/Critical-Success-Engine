import { dirname, relative, resolve } from "node:path";
import { EngineModuleEntries, ProjectRules } from "../../../../CSEngine/Core/BuildTools/ProjectModuleRules.ts";
import { CSharpProjectIn, ResolveProject } from "../../../../CSEngine/Core/BuildTools/ProjectResolution.ts";
import { RulesFileOf, RulesTargetOf } from "../../../../CSEngine/Core/BuildTools/ModuleRulesFiles.ts";
import { CoreModuleName } from "../../../../CSEngine/Core/Source/Engine/Modules/ModuleRules.ts";
import { ReadProjectText, WriteProjectText } from "../../../Modules/ContentBrowser/Source/ProjectStore.ts";
import { ReadModuleSelection, UpdateModuleSelection } from "./ProjectModuleSelection.ts";

export interface FModuleSelection {
	Path: string;
	Expected: string;
	Choices: { Name: string; Direct: boolean; Required: boolean }[];
}

export interface FProjectModuleOptions {
	Modules: string[];
	Active: string;
	Selection?: FModuleSelection;
	Message?: string;
}

const useCode = { Error: "Open the module rules in Code to edit this project.", Code: "denied" } as const;

export async function ReadProjectModuleSelection(
	file: string | undefined, plugins: string[], requested?: string,
): Promise<FProjectModuleOptions | typeof useCode> {
	if (!file) return useCode;
	try {
		const project = ResolveProject(file, { Registry: "", Default: "" });
		const runtime = project.Project.Modules.filter((module) => module.Type === "Runtime");
		const active = requested === undefined
			? runtime.find((module) => module.Primary) ?? runtime[0]
			: runtime.find((module) => module.Name === requested);
		if (!active) return useCode;
		const options = { Modules: runtime.map(({ Name }) => Name), Active: active.Name };
		const rulePath = ({ Name, Entry, Rules }: typeof active) => relative(project.Directory, resolve(
			project.Directory, Rules ?? RulesFileOf(Name, Entry),
		)).replaceAll("\\", "/");
		const Path = rulePath(active);
		if (project.Project.Modules.some((module) => module !== active && rulePath(module).toLowerCase() === Path.toLowerCase())) {
			return { ...options, Message: "Several modules share this rules file. Edit it in Code." };
		}
		if (!Path.startsWith("Source/")) return { ...options, Message: useCode.Error };
		const Expected = ReadProjectText(project.Directory, Path);
		const selection = Expected === null ? undefined : ReadModuleSelection(Expected);
		if (!selection || Expected === null) return { ...options, Message: useCode.Error };
		const rules = await ProjectRules(project, plugins, RulesTargetOf("development"));
		const hasCSharp = CSharpProjectIn(project.Directory) !== null;
		return { ...options, Selection: {
			Path, Expected,
			Choices: EngineModuleEntries.filter(({ Name }) => Name !== CoreModuleName && Name !== "CSRender").map(({ Name }) => ({
				Name,
				Direct: selection.Private.includes(Name),
				Required: (hasCSharp && Name === "CSharpScripting") || selection.Public.includes(Name)
					|| (rules.EnabledEngine.includes(Name) && !selection.Private.includes(Name)),
			})),
		} };
	} catch {
		return useCode;
	}
}

export async function WriteProjectModuleSelection(file: string | undefined, plugins: string[], body: Record<string, unknown>) {
	if (typeof body.Module !== "string" || !file) return useCode;
	const options = await ReadProjectModuleSelection(file, plugins, body.Module);
	if ("Error" in options || !options.Selection) return useCode;
	const selection = options.Selection;
	if (body.Path !== selection.Path || body.Expected !== selection.Expected) {
		return { Error: "The rules changed on disk. Reopen Select modules before saving.", Code: "conflict" } as const;
	}
	if (!Array.isArray(body.Selected) || body.Selected.some((name) => typeof name !== "string")) return useCode;
	const changeable = selection.Choices.filter(({ Required }) => !Required).map(({ Name }) => Name);
	const next = UpdateModuleSelection(selection.Expected, [...new Set<string>(body.Selected)], changeable);
	if (next === undefined) return useCode;
	return WriteProjectText(dirname(file), selection.Path, next, selection.Expected);
}

/** @deprecated Use FModuleSelection. */
export type { FModuleSelection as ModuleSelection };

/** @deprecated Use FProjectModuleOptions. */
export type { FProjectModuleOptions as ProjectModuleOptions };
