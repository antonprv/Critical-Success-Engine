// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { ControlBase } from "../Source/Core/ControlBase";
import { ButtonController, type ButtonEvents } from "../Source/Controls/ButtonController";
import { AllThemes, GetTheme, EThemeFamily, EWinTheme } from "../Source/Core/Themes";

describe("ControlBase", () => {
	class Probe extends ControlBase {}

	it("routes the canonical emitter through an existing subclass override", () => {
		const calls: (keyof ButtonEvents)[] = [];
		class LegacyButton extends ButtonController {
			protected override Emit<K extends keyof ButtonEvents>(event: K, ...args: ButtonEvents[K]): void {
				calls.push(event);
				super.Emit(event, ...args);
			}

			public ClickThroughCanonicalEmitter(): void {
				this.EmitProtected("click");
			}
		}
		const control = new LegacyButton();
		control.Events.On("click", () => calls.push("click"));
		control.ClickThroughCanonicalEmitter();
		control.Press();
		control.Release(true);
		expect(calls).toEqual(["click", "click", "press", "release", "click", "click"]);
	});

	it("tracks enabled, visible, focused and hovered, emitting a change event only on real changes", () => {
		const control = new Probe();
		const log: string[] = [];
		control.Events.On("enabled-change", (v) => log.push(`enabled ${v}`));
		control.Events.On("visible-change", (v) => log.push(`visible ${v}`));
		control.Events.On("focus-change", (v) => log.push(`focus ${v}`));
		control.Events.On("hover-change", (v) => log.push(`hover ${v}`));

		expect([control.Enabled, control.Visible, control.Focused, control.Hovered]).toEqual([true, true, false, false]);
		control.SetEnabled(true);
		control.Focus();
		control.Focus();
		control.HoverEnter();
		control.SetVisible(false);
		control.HoverLeave();
		control.Blur();
		control.SetEnabled(false);
		expect(log).toEqual(["focus true", "hover true", "visible false", "hover false", "focus false", "enabled false"]);
	});

	it("a disabled control can't take focus or hover, and disabling drops both", () => {
		const control = new Probe();
		control.Focus();
		control.HoverEnter();
		control.SetEnabled(false);
		expect([control.Focused, control.Hovered]).toEqual([false, false]);
		control.Focus();
		control.HoverEnter();
		expect([control.Focused, control.Hovered]).toEqual([false, false]);
	});

	it("options set the initial flags", () => {
		const control = new Probe({ Enabled: false, Visible: false });
		expect([control.Enabled, control.Visible]).toEqual([false, false]);
	});
});

describe("themes", () => {
	it("covers every Windows from 98 to 7 and their colour schemes, each in one of three looks", () => {
		expect(AllThemes.map((t) => t.Id)).toEqual([
			EWinTheme.Win98, EWinTheme.WinMe, EWinTheme.Win2000, EWinTheme.Classic,
			EWinTheme.XpBlue, EWinTheme.XpOlive, EWinTheme.XpSilver, EWinTheme.XpRoyale,
			EWinTheme.VistaBasic, EWinTheme.VistaAero, EWinTheme.Win7Basic, EWinTheme.Win7Aero,
		]);
		expect(AllThemes.filter((t) => t.Family === EThemeFamily.Classic).map((t) => t.Id)).toEqual([EWinTheme.Win98, EWinTheme.WinMe, EWinTheme.Win2000, EWinTheme.Classic]);
		expect(AllThemes.filter((t) => t.Family === EThemeFamily.Luna)).toHaveLength(4);
		expect(AllThemes.filter((t) => t.Family === EThemeFamily.Aero)).toHaveLength(4);
	});

	it("each theme has a name, a year and a CSS class; looking one up returns it", () => {
		const xp = GetTheme(EWinTheme.XpBlue);
		expect(xp).toMatchObject({ Name: "Windows XP (Blue)", Year: 2001, Family: EThemeFamily.Luna, ClassName: "win-theme--xp-blue" });
		for (const theme of AllThemes) {
			expect(theme.Name).toMatch(/^Windows /);
			expect(theme.ClassName).toBe(`win-theme--${theme.Id}`);
			expect(GetTheme(theme.Id)).toBe(theme);
		}
	});
});
