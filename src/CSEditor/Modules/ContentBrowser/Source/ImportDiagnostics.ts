// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FContentImportDiagnostic {
	Ok: false;
	Diagnostic: string;
}

const NeedsImporter = new Set([".fbx", ".obj", ".glb", ".gltf", ".png", ".jpg", ".jpeg", ".dds", ".tga"]);

/**
 * Import cannot succeed until a runtime importer exists.
 * TEX is ambiguous: an unknown dialect is reported and the file is not decoded.
 */
export function DiagnoseImport(fileName: string): FContentImportDiagnostic {
	const normal = fileName.replaceAll("\\", "/").trim();
	if (!normal) return { Ok: false, Diagnostic: "Choose a file to import." };
	if (normal.startsWith("/") || normal.includes("..")) return { Ok: false, Diagnostic: "That path is not allowed." };
	const dot = normal.lastIndexOf(".");
	const extension = dot < 0 ? "" : normal.slice(dot).toLowerCase();
	if (extension === ".tex") return { Ok: false, Diagnostic: "The TEX dialect is unknown. The file was not decoded." };
	if (NeedsImporter.has(extension)) return { Ok: false, Diagnostic: "No runtime importer is available. The original was not converted." };
	return { Ok: false, Diagnostic: "That file is not an import type." };
}

/** @deprecated Use FContentImportDiagnostic. */
export type { FContentImportDiagnostic as ImportDiagnostic };
