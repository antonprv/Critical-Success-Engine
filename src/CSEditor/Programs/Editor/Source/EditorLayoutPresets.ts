// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";

/** A saved arrangement of the editor dock. */
export interface LayoutPreset {
	Name: string;
	Splits: Record<string, number[]>;
	Hidden: string[];
	Console: boolean;
}

export function ReadLayoutPresets(stored: FJsonValue): LayoutPreset[] {
	if (!Array.isArray(stored)) return [];
	const presets: LayoutPreset[] = [];
	for (const entry of stored) {
		if (!IsPreset(entry)) continue;
		presets.push(entry as unknown as LayoutPreset);
	}
	return presets;
}

function IsPreset(value: FJsonValue): boolean {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const name = value["Name"];
	const splits = value["Splits"];
	const hidden = value["Hidden"];
	const console = value["Console"];
	return typeof name === "string" && typeof splits === "object" && splits !== null && !Array.isArray(splits)
		&& Array.isArray(hidden) && typeof console === "boolean";
}
