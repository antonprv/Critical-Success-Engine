// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Application } from "@cse/program";
import { EditorForm, ActiveEditor } from "./EditorForm";

export async function main(): Promise<void> {
	await Application.Run(EditorForm, "EditorShell");
	try {
		const response = await fetch("/cse-project.json");
		if (!response.ok || !ActiveEditor) return;
		const project = await response.json() as { Name?: string; Content?: string[]; Source?: string[]; };
		if (project.Name) ActiveEditor.ShowProject(project.Name, project.Content ?? [], project.Source ?? []);
	} catch {
		// The fixture project stays on screen when no folder is served.
	}
}
