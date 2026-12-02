// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FScriptsCompileStatus } from "../../../../Core/Source/Engine/Projects/ProjectCompileStatus";

import { ReadProjectStatusJson } from "./ProjectStatusTransport";

const States = new Set(["absent", "building", "ready", "failed", "cancelled"]);

/** A 4096-character diagnostic can contain escaped Unicode/control characters. */
export async function ReadCompileStatus(url: string): Promise<FScriptsCompileStatus> {
	const status = await ReadProjectStatusJson(url, "/__cse/scripts-status", "compile status", 32768) as FScriptsCompileStatus | null;
	if (!status || !States.has(status.state)
		|| ![status.revision, status.completed, status.successful].every(n => Number.isSafeInteger(n) && n >= 0)
		|| status.successful > status.completed || status.completed > status.revision
		|| !(status.error === null || (typeof status.error === "string" && status.error.length <= 4096))) {
		throw new Error("The compile status response is invalid.");
	}
	return {
		state: status.state, revision: status.revision, completed: status.completed,
		successful: status.successful, error: status.error,
	};
}
