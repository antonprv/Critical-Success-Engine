// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** How the toolkit's components look: the same components, controllers and skins, two sets of styles. */
export const enum EWinKit {
	/** Windows 98 to 7 (the EWinTheme themes). */
	Classic = "classic",
	/** Tailwind CSS design tokens: any palette, light or dark, any radius. */
	Tailwind = "tailwind",
	/**
	 * Kept so a saved look named quasar still loads. The theme provider draws it as Bootstrap.
	 */
	Quasar = "quasar",
	/** Bootstrap 5: system font, bordered fields, filled primary buttons. */
	Bootstrap = "bootstrap",
	/** Babylon.js Editor chrome: Inter, 8px corners, #222 / #333 when dark. */
	Babylon = "babylon",
	/** PhotoCraft's Photoshop chrome: flat grey panels, 3px corners, blue #378ef0. */
	Craft = "craft",
}

export const AllKits: readonly EWinKit[] = [EWinKit.Classic, EWinKit.Tailwind, EWinKit.Bootstrap, EWinKit.Babylon, EWinKit.Craft];

/** The kit's name for people. */
export const KitLabels: Readonly<Record<EWinKit, string>> = {
	[EWinKit.Classic]: "Windows (Classic)",
	[EWinKit.Tailwind]: "Tailwind",
	[EWinKit.Quasar]: "Bootstrap",
	[EWinKit.Bootstrap]: "Bootstrap",
	[EWinKit.Babylon]: "Babylon",
	[EWinKit.Craft]: "Craft",
};

/** Every colour palette of Tailwind CSS 4, in Tailwind's order: any of them can be the accent. */
export const TailwindAccents: readonly string[] = [
	"red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet",
	"purple", "fuchsia", "pink", "rose", "slate", "gray", "zinc", "neutral", "stone", "mauve", "olive", "mist", "taupe",
];

/** Tailwind's grey families: surfaces, borders and text are drawn from one of them. */
export const TailwindNeutrals: readonly string[] = ["slate", "gray", "zinc", "neutral", "stone", "mauve", "olive", "mist", "taupe"];

/** Tailwind's radius scale (plus none and full). */
export const TailwindRadii: readonly string[] = ["none", "xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl", "full"];

export interface FTailwindTheme {
	Accent: string;
	Neutral: string;
	Dark: boolean;
	Radius: string;
}

export const DefaultTailwindTheme: Readonly<FTailwindTheme> = Object.freeze({ Accent: "indigo", Neutral: "zinc", Dark: false, Radius: "md" });

/** Bootstrap's blue, small corners. Also the stand-in for a saved Quasar look. */
export const DefaultQuasarTheme: Readonly<FTailwindTheme> = Object.freeze({ Accent: "blue", Neutral: "gray", Dark: false, Radius: "sm" });

export const DefaultBootstrapTheme: Readonly<FTailwindTheme> = DefaultQuasarTheme;

/** Babylon's indigo accent. Dark is the editor's usual panels. */
export const DefaultBabylonTheme: Readonly<FTailwindTheme> = Object.freeze({ Accent: "indigo", Neutral: "zinc", Dark: true, Radius: "lg" });

/** The classes that select a Tailwind theme on the kit's root element. */
export function TailwindThemeClasses(theme: FTailwindTheme): string[] {
	const classes = ["win-kit--tailwind", `tw-accent--${theme.Accent}`, `tw-neutral--${theme.Neutral}`, `tw-radius--${theme.Radius}`];
	if (theme.Dark) classes.push("tw-dark");
	return classes;
}

/**
 * The classes of the Quasar kit's root: its own (Styles/quasar-kit.css draws every toolkit component as Quasar draws
 * its own) and the palette's variables - not the Tailwind kit's look. A palette other than Quasar's default replaces
 * Quasar's primary colour.
 */
/** Classes for the Bootstrap kit. A saved Quasar look uses the same classes. */
export function BootstrapThemeClasses(theme: FTailwindTheme): string[] {
	const classes = ["win-kit--bootstrap", `tw-accent--${theme.Accent}`, `tw-neutral--${theme.Neutral}`];
	if (theme.Accent !== DefaultBootstrapTheme.Accent) classes.push("bk-brand--palette");
	if (theme.Dark) classes.push("tw-dark");
	return classes;
}

/** @deprecated Draws as Bootstrap. */
export const QuasarThemeClasses = BootstrapThemeClasses;

export function BabylonThemeClasses(theme: FTailwindTheme): string[] {
	const classes = ["win-kit--babylon", `tw-accent--${theme.Accent}`, `tw-neutral--${theme.Neutral}`];
	if (theme.Accent !== DefaultBabylonTheme.Accent) classes.push("bb-brand--palette");
	if (theme.Dark) classes.push("tw-dark");
	return classes;
}

/** PhotoCraft's medium grey. Dark is that default; light is Photoshop's lightest panels. */
export const DefaultCraftTheme: Readonly<FTailwindTheme> = Object.freeze({ Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" });

export function CraftThemeClasses(theme: FTailwindTheme): string[] {
	const classes = ["win-kit--craft", `tw-accent--${theme.Accent}`, `tw-neutral--${theme.Neutral}`];
	if (theme.Accent !== DefaultCraftTheme.Accent) classes.push("cf-brand--palette");
	if (theme.Dark) classes.push("tw-dark");
	return classes;
}

/** @deprecated Use FTailwindTheme. */
export type { FTailwindTheme as TailwindTheme };

/** @deprecated Use EWinKit. */
export { EWinKit as WinKit };
