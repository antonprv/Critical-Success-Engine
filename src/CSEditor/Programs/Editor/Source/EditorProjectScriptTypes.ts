// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FScriptCatalogEntry } from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { DefaultComponentPresentation } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";
import type { FProjectTypeBody } from "../ProjectServe";
import type { IEditorScriptCatalogHost } from "./EditorScriptCatalog";

export function EditorTypeLibraryUrl(file?: string | null, host?: IEditorScriptCatalogHost): string {
	return file && host?.ReadGameScriptCatalog ? "/cse-types.json?base=1" : "/cse-types.json";
}

/** Converts only the last-good compiler declarations into editor authoring metadata. */
export function ProjectScriptTypeBodies(entries: readonly FScriptCatalogEntry[]): FProjectTypeBody[] {
	return entries.map(entry => {
		const displayName = entry.DisplayName;
		return {
			Name: entry.Name, Language: "ts", Text: entry.Text,
			Category: "Project", Path: entry.Path ?? entry.File,
			Selectable: true, bCompilerComponent: true,
			Icon: DefaultComponentPresentation.Icon,
			Subsystem: DefaultComponentPresentation.Subsystem,
			...(displayName ? { DisplayName: displayName } : {}),
			...(entry.ScriptAliases?.length ? { ScriptAliases: [...entry.ScriptAliases] } : {}),
			...(entry.bRequiresTransform === false ? { bRequiresTransform: false as const } : {}),
			...(entry.bOwnsPhysicsBody === true ? { bOwnsPhysicsBody: true as const } : {}),
			...(entry.RenderOwnership ? { RenderOwnership: entry.RenderOwnership } : {}),
		};
	});
}
