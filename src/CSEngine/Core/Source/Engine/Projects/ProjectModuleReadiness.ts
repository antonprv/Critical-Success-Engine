// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Module transforms are distinct from HTTP and managed artifact readiness. */
export type FGameModuleReadiness =
	| { state: "preparing"; }
	| { state: "ready"; }
	| { state: "failed"; error: string; };

/** An instance of an owned dev server; server identity prevents stale observations. */
export interface FGameModuleReadinessSnapshot {
	server: number;
	status: FGameModuleReadiness;
}
