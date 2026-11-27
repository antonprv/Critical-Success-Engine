// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** The three looks Windows had between 98 and 7. */
export const enum EThemeFamily {
	/** 3D bevels on grey: 98, ME, 2000, and the "Windows Classic" scheme of XP, Vista and 7. */
	Classic = "classic",
	/** XP's rounded, gradient chrome. */
	Luna = "luna",
	/** Vista and 7: glass frames (Aero) or their opaque fallback (Basic). */
	Aero = "aero",
}

/** Every theme the toolkit draws. The value is also the CSS modifier (`win-theme--xp-blue`). */
export const enum EWinTheme {
	Win98 = "win98",
	WinMe = "winme",
	Win2000 = "win2000",
	Classic = "classic",
	XpBlue = "xp-blue",
	XpOlive = "xp-olive",
	XpSilver = "xp-silver",
	XpRoyale = "xp-royale",
	VistaBasic = "vista-basic",
	VistaAero = "vista-aero",
	Win7Basic = "win7-basic",
	Win7Aero = "win7-aero",
}

export interface FThemeInfo {
	readonly Id: EWinTheme;
	readonly Name: string;
	readonly Year: number;
	readonly Family: EThemeFamily;
	readonly ClassName: string;
}

const Theme = (Id: EWinTheme, Name: string, Year: number, Family: EThemeFamily): FThemeInfo =>
	Object.freeze({ Id, Name, Year, Family, ClassName: `win-theme--${Id}` });

export const AllThemes: readonly FThemeInfo[] = Object.freeze([
	Theme(EWinTheme.Win98, "Windows 98", 1998, EThemeFamily.Classic),
	Theme(EWinTheme.WinMe, "Windows ME", 2000, EThemeFamily.Classic),
	Theme(EWinTheme.Win2000, "Windows 2000", 2000, EThemeFamily.Classic),
	Theme(EWinTheme.Classic, "Windows Classic (XP, Vista, 7)", 2001, EThemeFamily.Classic),
	Theme(EWinTheme.XpBlue, "Windows XP (Blue)", 2001, EThemeFamily.Luna),
	Theme(EWinTheme.XpOlive, "Windows XP (Olive Green)", 2001, EThemeFamily.Luna),
	Theme(EWinTheme.XpSilver, "Windows XP (Silver)", 2001, EThemeFamily.Luna),
	Theme(EWinTheme.XpRoyale, "Windows XP (Media Center Royale)", 2005, EThemeFamily.Luna),
	Theme(EWinTheme.VistaBasic, "Windows Vista (Basic)", 2007, EThemeFamily.Aero),
	Theme(EWinTheme.VistaAero, "Windows Vista (Aero)", 2007, EThemeFamily.Aero),
	Theme(EWinTheme.Win7Basic, "Windows 7 (Basic)", 2009, EThemeFamily.Aero),
	Theme(EWinTheme.Win7Aero, "Windows 7 (Aero)", 2009, EThemeFamily.Aero),
]);

const ById = new Map(AllThemes.map((theme) => [theme.Id, theme]));

export function GetTheme(id: EWinTheme): FThemeInfo {
	return ById.get(id)!;
}

/** @deprecated Use FThemeInfo. */
export type { FThemeInfo as ThemeInfo };

/** @deprecated Use EThemeFamily. */
export { EThemeFamily as ThemeFamily };

/** @deprecated Use EWinTheme. */
export { EWinTheme as WinTheme };
