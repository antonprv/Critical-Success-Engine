// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Compiler-derived metadata, never a runtime constructor or evaluated script.
 */
export interface FScriptEnumField {
	Name: string;
	Choices: readonly { Name: string; Value: string | number }[];
	Default?: string | number;
}

export interface FScriptCatalogEntry {
	Name: string;
	File: string;
	Export: string;
	Module: string;
	Text: string;
	Path?: string;
	DisplayName?: string;
	ScriptAliases?: string[];
	bRequiresTransform?: false;
	bOwnsPhysicsBody?: true;
	bAuthoredCollisionBody?: true;
	EnumFields?: readonly FScriptEnumField[];
	RenderOwnership?: "Mesh Renderer" | "Material";
}

/**
 * Entries always describe the last successful revision, even during failure.
 */
export interface FScriptCatalogSnapshot {
	state: "building" | "ready" | "failed";
	revision: number;
	completed: number;
	successful: number;
	error: string | null;
	entries: readonly FScriptCatalogEntry[];
}

export interface FManagedComponentSourceLocation {
	File: string;
	Line: number;
	Column: number;
}

export interface FManagedCollectionShape {
	Kind: "list" | "dictionary";
	ElementType: "System.Boolean" | "System.String" | "System.Int32" | "System.Double";
}

export interface FManagedComponentMember {
	Name: string;
	DeclaringType: string;
	Type: string;
	Kind: "field" | "property";
	Writable: boolean;
	Exposed: boolean;
	DisplayName: string | null;
	EnumNames?: readonly string[];
	EnumDefault?: string;
	Collection?: FManagedCollectionShape;
}

export function IsManagedCollectionShape(
	value: unknown, type: string,
): value is FManagedCollectionShape {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) {
		return false;
	}
	const { Kind, ElementType } = value as Partial<FManagedCollectionShape>;

	if ( ElementType !== "System.Boolean" && ElementType !== "System.String"
		&& ElementType !== "System.Int32" && ElementType !== "System.Double" ) {
		return false;
	}

	if ( Kind === "dictionary" ) {
		return type === "System.Collections.Generic.Dictionary`2[System.String,"
			+ ElementType + "]";
	}

	return Kind === "list" && ( type === ElementType + "[]"
		|| type === "System.Collections.Generic.List`1[" + ElementType + "]" );
}

export function IsManagedEnumNames( value: unknown ): value is string[] {
	return Array.isArray( value ) && value.length <= 4096
		&& value.every( name => typeof name === "string" && name.length > 0 && name.length <= 512
			&& name.trim() === name && !/[\u0000-\u001f\u007f]/.test( name ) )
		&& new Set( value ).size === value.length;
}

export interface FManagedComponentDeclaration {
	Name: string;
	FullName: string;
	DisplayName: string | null;
	ScriptAliases: readonly string[];
	Members: readonly FManagedComponentMember[];
	SourceLocations: readonly FManagedComponentSourceLocation[];
}

/** Metadata for the current compiled C# game assembly, never imported as JS. */
export interface FManagedComponentCatalog {
	AssemblyName: string;
	ModuleVersionId: string;
	Components: readonly FManagedComponentDeclaration[];
}

/**
 * The last successful managed catalog remains available during a later failure.
 */
export interface FManagedComponentCatalogSnapshot {
	state: "absent" | "building" | "ready" | "failed";
	revision: number;
	completed: number;
	successful: number;
	error: string | null;
	catalog: FManagedComponentCatalog | null;
}

/**
 * One Vite endpoint transports both languages without conflating their loaders.
 */
export interface FProjectScriptCatalogSnapshot {
	status: FScriptCatalogSnapshot;
	managed: FManagedComponentCatalogSnapshot;
}

/** Revision numbers restart with the owning dev server generation. */
export interface FGameScriptCatalogSnapshot
	extends FProjectScriptCatalogSnapshot {
	server: number;
}
