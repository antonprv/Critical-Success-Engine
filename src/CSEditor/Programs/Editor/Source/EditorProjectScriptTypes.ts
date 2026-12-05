// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FManagedComponentDeclaration,
	FScriptCatalogEntry,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { DefaultComponentPresentation } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";
import type { FProjectTypeBody } from "../ProjectServe";
import type { IEditorScriptCatalogHost } from "./EditorScriptCatalog";

export function EditorTypeLibraryUrl(file?: string | null, host?: IEditorScriptCatalogHost): string {
	return file && host?.ReadGameScriptCatalog ? "/cse-types.json?base=1" : "/cse-types.json";
}

/** Converts compiler-derived declarations into editor authoring metadata without source reads. */
export function ProjectScriptTypeBodies(
	entries: readonly FScriptCatalogEntry[],
	managed: readonly FManagedComponentDeclaration[] = [],
	engineModules: readonly string[] = [],
): FProjectTypeBody[] {
	const scripts: FProjectTypeBody[] = entries.map( entry => {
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
			...(entry.bAuthoredCollisionBody === true ? { bAuthoredCollisionBody: true as const } : {}),
			...(entry.EnumFields ? { EnumFields: entry.EnumFields } : {}),
			...(entry.VectorFields ? { VectorFields: entry.VectorFields } : {}),
			...(entry.Vector2Fields ? { Vector2Fields: entry.Vector2Fields } : {}),
			...(entry.VectorDefaults ? { VectorDefaults: entry.VectorDefaults } : {}),
			...(entry.ExposedFields ? { ExposedFields: entry.ExposedFields } : {}),
			...(entry.RenderOwnership ? { RenderOwnership: entry.RenderOwnership } : {}),
		};
	} );
	const csharpEnabled = engineModules.includes( "CSharpScripting" );
	const components: FProjectTypeBody[] = managed.map( component => {
		const sourcePath = component.SourceLocations[0]?.File;
		return {
			Name: component.FullName,
			Language: "csharp",
			Text: "",
			Category: "Project",
			MapKey: component.FullName,
			DisplayName: component.DisplayName ?? component.Name,
			ScriptAliases: [...component.ScriptAliases],
			Members: component.Members,
			Selectable: csharpEnabled,
			bCompilerComponent: true,
			Icon: DefaultComponentPresentation.Icon,
			Subsystem: DefaultComponentPresentation.Subsystem,
			...(sourcePath ? { Path: sourcePath } : {}),
			...(csharpEnabled ? {} : { UnavailableModule: "CSharpScripting" }),
		};
	} );
	return [...scripts, ...components];
}
