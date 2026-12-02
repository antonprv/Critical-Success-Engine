// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * Compiler-derived metadata, never a runtime constructor or evaluated script.
 */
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

/** Revision numbers restart with the owning dev server generation. */
export interface FGameScriptCatalogSnapshot {
	server: number;
	status: FScriptCatalogSnapshot;
}
