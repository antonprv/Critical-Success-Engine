// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Application } from "@cse/program";
import { EditorForm, ActiveEditor } from "./EditorForm";
import type { TypeBody } from "../ProjectServe";
import type { ProjectModuleSummary } from "./ProjectModuleSummary";

export async function main(): Promise<void> {
	await Application.Run(EditorForm, "EditorShell");
	ActiveEditor?.ClearProject();
	try {
		const response = await fetch("/cse-project.json");
		if (!response.ok || !ActiveEditor) return;
		const project = await response.json() as {
			Name?: string; Content?: string[]; Source?: string[]; ProjectFile?: string;
			EngineModules?: string[];
			ModuleRulesError?: string;
			ModuleSummary?: ProjectModuleSummary;
		};
		if (project.Name) ActiveEditor.ShowProject(
			project.Name, project.Content ?? [], project.Source ?? [],
			project.ProjectFile, project.EngineModules, project.ModuleSummary,
		);
		if (ActiveEditor) await ActiveEditor.LoadProjectPlugins(project.Content ?? []);
		if (ActiveEditor) await ActiveEditor.OpenScene();
		const types = await fetch("/cse-types.json");
		if (types.ok && ActiveEditor) {
			const library = await types.json() as { Types?: TypeBody[]; };
			if (library.Types) ActiveEditor.UseTypes(library.Types);
		}
		if (ActiveEditor) await ActiveEditor.LoadFolders();
		if (project.ModuleRulesError) ActiveEditor?.ReportModuleRulesError(project.ModuleRulesError);
	} catch {
		ActiveEditor?.ClearProject();
	}
}
