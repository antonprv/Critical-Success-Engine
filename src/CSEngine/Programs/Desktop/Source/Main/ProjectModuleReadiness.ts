// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FGameModuleReadiness } from "../../../../Core/Source/Engine/Projects/ProjectModuleReadiness";
import { ReadProjectStatusResponse } from "./ProjectStatusTransport";

const Invalid = (): never => { throw new Error("The module readiness response is invalid."); };

/** Retries a failed warmup through the fixed local control endpoint. */
export async function RetryModuleReadiness(
	url: string,
): Promise<FGameModuleReadiness | null> {
	const response = await ReadProjectStatusResponse(
		url, "/__cse/modules-ready/retry", "module readiness retry",
		8192, [202, 409], "POST",
	);
	const status = response.value as { state?: unknown; error?: unknown } | null;
	if (!status || typeof status !== "object") return Invalid();

	if (response.status === 409) {
		switch (status.state) {
			case "preparing":
			case "ready":
				if (status.error !== undefined) return Invalid();
				return null;
			case "failed":
				if (typeof status.error !== "string" || status.error.length > 2048) {
					return Invalid();
				}
				return null;
			default:
				return Invalid();
		}
	}
	if (response.status !== 202 || status.state !== "preparing"
		|| status.error !== undefined) return Invalid();
	return { state: "preparing" };
}

/** Reads only the fixed, bounded module-preparation endpoint from an owned server. */
export async function ReadModuleReadiness(url: string): Promise<FGameModuleReadiness> {
	const response = await ReadProjectStatusResponse(
		url, "/__cse/modules-ready", "module readiness", 8192, [202, 200, 500],
	);
	const status = response.value as { state?: unknown; error?: unknown } | null;
	if (!status || typeof status !== "object") return Invalid();

	switch (status.state) {
		case "preparing":
			if (response.status !== 202 || status.error !== undefined) return Invalid();
			return { state: "preparing" };
		case "ready":
			if (response.status !== 200 || status.error !== undefined) return Invalid();
			return { state: "ready" };
		case "failed":
			if (response.status !== 500 || typeof status.error !== "string"
				|| status.error.length > 2048) return Invalid();
			return { state: "failed", error: status.error };
		default:
			return Invalid();
	}
}
