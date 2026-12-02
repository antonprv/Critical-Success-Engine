// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A published artifact is not necessarily applied to a running game. */
export interface FScriptsCompileStatus {
	state: "absent" | "building" | "ready" | "failed" | "cancelled";
	revision: number;
	completed: number;
	successful: number;
	error: string | null;
}

/** An instance of an owned dev server; revision numbers restart on a new server. */
export interface FGameCompileSnapshot {
	server: number;
	status: FScriptsCompileStatus;
}
