// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FLayoutPreset } from "./EditorLayoutPresets";

export function CaptureDockLayout(
	name: string,
	splits: readonly { Id: string; Weights: readonly number[] }[],
	panels: readonly { Id: string; Visible: boolean }[],
	console: boolean,
): FLayoutPreset {
	return {
		Name: name,
		Splits: Object.fromEntries(splits.map(({ Id, Weights }) => [Id, [...Weights]])),
		Hidden: panels.filter(({ Visible }) => !Visible).map(({ Id }) => Id),
		Console: console,
	};
}

export function PlanDockLayout(
	preset: FLayoutPreset, defaults: FLayoutPreset, splits: readonly string[], panels: readonly string[],
): { Splits: { Id: string; Weights: number[] }[]; Panels: { Id: string; Visible: boolean }[] } {
	const weights: { Id: string; Weights: number[] }[] = [];
	for (const id of splits) {
		const saved = preset.Splits[id];
		if (saved && saved.length === defaults.Splits[id]?.length) weights.push({ Id: id, Weights: saved });
	}
	return {
		Splits: weights,
		Panels: panels.map((Id) => ({ Id, Visible: !preset.Hidden.includes(Id) })),
	};
}
