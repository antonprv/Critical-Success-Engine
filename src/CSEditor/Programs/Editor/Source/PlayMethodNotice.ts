// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Toast for one Play method result. The caption names the last applied revision. */
export function PlayMethodNotice(input: {
	applied: boolean;
	revision: number;
	label: string;
}): {
	message: string;
	caption: string;
	type: "positive" | "warning";
	timeout: number;
	position: "bottom-right";
	group: false;
	html: false;
} {
	const revision = input.revision > 0
		? `Play r${input.revision}`
		: "No Play revision";
	return {
		message: input.applied
			? "Updated the running method."
			: "Kept the running method.",
		caption: `${revision} · ${input.label}`,
		type: input.applied ? "positive" : "warning",
		timeout: 3000,
		position: "bottom-right",
		group: false,
		html: false,
	};
}

/** Toast when Play keeps the last revision and waits for Stop. */
export function PlayDeferredNotice(revision: number): {
	message: string;
	caption: string;
	type: "warning";
	timeout: number;
	position: "bottom-right";
	group: false;
	html: false;
} {
	return {
		message: "Deferred the edit until Stop.",
		caption: revision > 0 ? `Play r${revision}` : "No Play revision",
		type: "warning",
		timeout: 3000,
		position: "bottom-right",
		group: false,
		html: false,
	};
}
