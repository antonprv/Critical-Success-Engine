// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ToolThemes, type FToolThemePreset } from "@cse/ui";

/** A theme the tools can wear. The same list as the profiler and the table editor. */
export type ThemeChoice = FToolThemePreset;

/** Every theme the programs share: classic Windows, Tailwind, Bootstrap, Babylon and Craft. */
export const ThemeChoices: readonly ThemeChoice[] = ToolThemes;
