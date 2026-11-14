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
		const scene = await fetch("/cse-scene.json");
		if (scene.ok && ActiveEditor) {
			const body = await scene.json() as { Names?: string[]; Entities?: { Name: string; LocalId?: string; Position?: [number, number, number]; Components: { Kind: "comp" | "csharp"; Type: string; }[]; }[]; };
			if (body.Entities && body.Entities.length > 0) ActiveEditor.UseOutline(body.Entities);
			else if (body.Names) ActiveEditor.UseScene(body.Names);
		}
		const types = await fetch("/cse-types.json");
		if (types.ok && ActiveEditor) {
			const library = await types.json() as { Types?: { Name: string; Language: "ts" | "csharp"; Text: string; }[]; };
			if (library.Types) ActiveEditor.UseTypes(library.Types);
		}
		if (ActiveEditor) await ActiveEditor.LoadFolders();
	} catch {
		// The fixture project stays on screen when no folder is served.
	}
}
