// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FScriptsCompileStatus } from "../../../../Core/Source/Engine/Projects/ProjectCompileStatus";

const States = new Set(["absent", "building", "ready", "failed", "cancelled"]);

/** Only the runner's already-announced loopback endpoint is passed here. Never follow redirects. */
export async function ReadCompileStatus(url: string): Promise<FScriptsCompileStatus> {
	const response = await fetch(new URL("/__cse/scripts-status", url), {
		redirect: "error", cache: "no-store", signal: AbortSignal.timeout(2000),
	});
	if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json") || !response.body) {
		await response.body?.cancel();
		throw new Error("The compile status endpoint did not return JSON.");
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			// A 4096-character diagnostic may contain escaped Unicode/control characters.
			if (size > 32768) throw new Error("The compile status response is too large.");
			chunks.push(value);
		}
	} finally { await reader.cancel(); }
	const status = JSON.parse(Buffer.concat(chunks).toString("utf8")) as FScriptsCompileStatus | null;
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
