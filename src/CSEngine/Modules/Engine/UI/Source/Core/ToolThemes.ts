// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { DefaultBabylonTheme, DefaultBootstrapTheme, DefaultCraftTheme, DefaultTailwindTheme, EWinKit, type FTailwindTheme } from "./Kits";
import { AllThemes, EWinTheme } from "./Themes";

/** A named look every engine program can wear from its theme combo. */
export interface FToolThemePreset {
	Label: string;
	Kit: EWinKit;
	Theme: EWinTheme;
	Tailwind: FTailwindTheme;
}

/** Every classic Windows theme, then Tailwind and Quasar, light and dark. */
export const ToolThemes: readonly FToolThemePreset[] = [
	...AllThemes.map((theme) => ({
		Label: theme.Name, Kit: EWinKit.Classic, Theme: theme.Id, Tailwind: { ...DefaultTailwindTheme },
	})),
	{ Label: "Tailwind (light)", Kit: EWinKit.Tailwind, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultTailwindTheme } },
	{ Label: "Tailwind (dark)", Kit: EWinKit.Tailwind, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultTailwindTheme, Dark: true } },
	{ Label: "Bootstrap (light)", Kit: EWinKit.Bootstrap, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultBootstrapTheme } },
	{ Label: "Bootstrap (dark)", Kit: EWinKit.Bootstrap, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultBootstrapTheme, Dark: true } },
	{ Label: "Babylon (light)", Kit: EWinKit.Babylon, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultBabylonTheme, Dark: false } },
	{ Label: "Babylon (dark)", Kit: EWinKit.Babylon, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultBabylonTheme } },
	{ Label: "Craft (light)", Kit: EWinKit.Craft, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultCraftTheme, Dark: false } },
	{ Label: "Craft (dark)", Kit: EWinKit.Craft, Theme: EWinTheme.XpBlue, Tailwind: { ...DefaultCraftTheme } },
];

export const DefaultToolThemeIndex = ToolThemes.findIndex((theme) => theme.Label === "Bootstrap (dark)");

/**
 * A stored theme: its label, or a leftover index from the five-theme combo
 * (Quasar, Quasar dark, Tailwind, XP, Windows 7).
 */
export function ToolThemeIndex(saved: unknown, fallback = DefaultToolThemeIndex): number {
	if (typeof saved === "string") {
		const label = saved === "Quasar (light)" ? "Bootstrap (light)" : saved === "Quasar (dark)" ? "Bootstrap (dark)" : saved;
		const index = ToolThemes.findIndex((theme) => theme.Label === label);
		return index >= 0 ? index : fallback;
	}
	if (typeof saved !== "number" || !Number.isInteger(saved)) return fallback;
	const legacy = ["Bootstrap (light)", "Bootstrap (dark)", "Tailwind (light)", "Windows XP (Blue)", "Windows 7 (Aero)"];
	if (saved >= 0 && saved < legacy.length) {
		return ToolThemes.findIndex((theme) => theme.Label === legacy[saved]);
	}
	return ToolThemes[saved] ? saved : fallback;
}

/** @deprecated Use FToolThemePreset. */
export type { FToolThemePreset as ToolThemePreset };
