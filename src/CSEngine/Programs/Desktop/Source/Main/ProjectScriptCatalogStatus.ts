// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FScriptCatalogEntry, FScriptCatalogSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { ReadProjectStatusJson } from "./ProjectStatusTransport";

const States = new Set(["building", "ready", "failed"]);
const Invalid = (): never => { throw new Error("The script catalog response is invalid."); };

function NonemptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

/** Fixed endpoint, read-only metadata. It is not safe to execute declaration text or open paths from it. */
export async function ReadScriptCatalog(url: string): Promise<FScriptCatalogSnapshot> {
	const status = await ReadProjectStatusJson(url, "/__cse/script-catalog", "script catalog", 4 * 1024 * 1024) as FScriptCatalogSnapshot | null;
	if (!status || !States.has(status.state)
		|| ![status.revision, status.completed, status.successful].every(n => Number.isSafeInteger(n) && n >= 0)
		|| status.revision === 0 || status.successful > status.completed || status.completed > status.revision
		|| !Array.isArray(status.entries) || (status.successful === 0 && status.entries.length !== 0)) return Invalid();
	if (status.state === "building") {
		if (status.completed === status.revision || status.error !== null) return Invalid();
	} else if (status.state === "ready") {
		if (status.successful !== status.revision || status.error !== null) return Invalid();
	} else if (status.completed !== status.revision || status.successful === status.revision
		|| typeof status.error !== "string" || status.error.length > 4096) return Invalid();

	const names = new Set<string>();
	const entries: FScriptCatalogEntry[] = [];
	for (const entry of status.entries) {
		if (!entry || !NonemptyString(entry.Name) || !NonemptyString(entry.File)
			|| !NonemptyString(entry.Export) || !NonemptyString(entry.Module)
			|| typeof entry.Text !== "string" || names.has(entry.Name)) return Invalid();
		names.add(entry.Name);
		entries.push({ Name: entry.Name, File: entry.File, Export: entry.Export, Module: entry.Module, Text: entry.Text });
	}
	return {
		state: status.state, revision: status.revision, completed: status.completed,
		successful: status.successful, error: status.error, entries,
	};
}
