// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { EWinKit } from "../Source/Core/Kits";
import { AllThemes } from "../Source/Core/Themes";
import { DefaultToolThemeIndex, ToolThemeIndex, ToolThemes } from "../Source/Core/ToolThemes";

describe("ToolThemes", () => {
	it("lists every classic theme, then Tailwind and Quasar light and dark", () => {
		expect(ToolThemes.map((theme) => theme.Label)).toEqual([
			...AllThemes.map((theme) => theme.Name),
			"Tailwind (light)", "Tailwind (dark)", "Bootstrap (light)", "Bootstrap (dark)", "Babylon (light)", "Babylon (dark)", "Craft (light)", "Craft (dark)",
		]);
		expect(ToolThemes[DefaultToolThemeIndex]!.Label).toBe("Bootstrap (dark)");
		expect(ToolThemes.filter((theme) => theme.Kit === EWinKit.Classic)).toHaveLength(AllThemes.length);
	});

	it("reads a stored label, a leftover five-theme index, or falls back", () => {
		expect(ToolThemeIndex("Windows XP (Blue)")).toBe(ToolThemes.findIndex((theme) => theme.Label === "Windows XP (Blue)"));
		expect(ToolThemeIndex("no such theme")).toBe(DefaultToolThemeIndex);
		expect(ToolThemeIndex(1)).toBe(ToolThemes.findIndex((theme) => theme.Label === "Bootstrap (dark)"));
		expect(ToolThemeIndex("Quasar (dark)")).toBe(ToolThemes.findIndex((theme) => theme.Label === "Bootstrap (dark)"));
		expect(ToolThemeIndex("Quasar (light)")).toBe(ToolThemes.findIndex((theme) => theme.Label === "Bootstrap (light)"));
		expect(ToolThemeIndex(4)).toBe(ToolThemes.findIndex((theme) => theme.Label === "Windows 7 (Aero)"));
		expect(ToolThemeIndex(DefaultToolThemeIndex)).toBe(DefaultToolThemeIndex);
		expect(ToolThemeIndex(99)).toBe(DefaultToolThemeIndex);
		expect(ToolThemeIndex(1.5)).toBe(DefaultToolThemeIndex);
		expect(ToolThemeIndex(null)).toBe(DefaultToolThemeIndex);
	});
});
