// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { GApplication } from "@cse/program";
import { CSEditorForm, ActiveEditor } from "./EditorForm";
import type { FProjectTypeBody } from "../ProjectServe";
import type { FEditorProjectModules } from "./ProjectModuleSummary";
import { EditorTypeLibraryUrl } from "./EditorProjectScriptTypes";
import type { IEditorScriptCatalogHost } from "./EditorScriptCatalog";

export async function main(): Promise<void> {
	await GApplication.Run(CSEditorForm, "EditorShell");
	ActiveEditor?.ClearProject();
	try {
		const response = await fetch("/cse-project.json");
		if (!response.ok || !ActiveEditor) return;
		const project = await response.json() as FEditorProjectModules & {
			Name?: string; Content?: string[]; Source?: string[]; ProjectFile?: string;
		};
		if (project.Name) ActiveEditor.ShowProject(
			project.Name, project.Content ?? [], project.Source ?? [],
			project.ProjectFile, project,
		);
		if (ActiveEditor) await ActiveEditor.LoadProjectPlugins(project.Content ?? []);
		if (ActiveEditor) await ActiveEditor.OpenScene();
		const host = (window as Window & { cse?: { projects?: IEditorScriptCatalogHost; }; }).cse;
		const types = await fetch(EditorTypeLibraryUrl(project.ProjectFile, host?.projects));
		if (types.ok && ActiveEditor) {
			const library = await types.json() as FEditorProjectModules & { Types?: FProjectTypeBody[]; };
			if (library.ComponentCatalogError) ActiveEditor.ReportComponentCatalogError(library.ComponentCatalogError);
			else if (library.Types) ActiveEditor.UseTypes(library.Types);
		}
		if (ActiveEditor) await ActiveEditor.LoadFolders();
		if (project.ModuleRulesError) ActiveEditor?.ReportModuleRulesError(project.ModuleRulesError);
	} catch {
		ActiveEditor?.ClearProject();
	} finally {
		await ActiveEditor?.ApplyDesignQuery();
	}
}
