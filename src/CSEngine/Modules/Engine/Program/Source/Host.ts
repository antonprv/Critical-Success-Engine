// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createApp, h, reactive, type App } from "vue";
import { CSIndexedDbBackend, CSSettingsStorage, type IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { ProjectWidgets, CSUiManager, CSUiScriptRegistry, WinNativeFrame, EWinKit, WinThemeProvider, EWinTheme, WinUiHost, type FTailwindTheme, type UiManifest } from "@cse/ui";
import { GApplication } from "./Application";
import { CSBrowserNative, NativeOf, type IProgramNative } from "./Native";

/** A program's look: the project's Ui.Theme (.cseproject); Quasar's own when it names none. */
export interface FProgramTheme {
	Kit: string;
	Theme: string;
	Tailwind?: FTailwindTheme;
}

export interface FProgramPage {
	Components?: Record<string, unknown>;
	ComponentsQuasar?: boolean;
	/** The program's name (the project's): its settings' database, the window's first title. */
	Name: string;
	/** Places native window controls over the right end of the program menu row. */
	WindowControlsInMenu?: boolean;
	Manifest: UiManifest;
	/** The documents' text, by their path in the manifest. */
	Documents: Readonly<Record<string, string>>;
	Main: (args: string[]) => void | Promise<void>;
	Theme?: FProgramTheme;
	/** The window's native side (the desktop app's preload by default). */
	Native?: IProgramNative;
	/** Where settings are kept (IndexedDB, one database per program, by default). */
	Storage?: IStorageBackend;
}

export const DefaultProgramTheme: FProgramTheme = { Kit: EWinKit.Bootstrap, Theme: EWinTheme.XpBlue, Tailwind: { Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" } };

/** The page's look, which a program changes on the fly (SetTheme). */
const look = reactive<FProgramTheme>({ ...DefaultProgramTheme });
let chromeNative: IProgramNative = new CSBrowserNative();

/** The native surface behind the themed frame follows the kit's light or dark palette. */
function ChromeOf(theme: FProgramTheme): { Color: string; Symbol: string; } {
	const dark = theme.Kit !== EWinKit.Classic && theme.Tailwind?.Dark === true;
	if (theme.Kit === EWinKit.Babylon) return dark ? { Color: "#222222", Symbol: "#f4f4f5" } : { Color: "#fafafa", Symbol: "#232323" };
	if (theme.Kit === EWinKit.Craft) return dark ? { Color: "#535353", Symbol: "#eeeeee" } : { Color: "#f0f0f0", Symbol: "#141414" };
	if (theme.Kit === EWinKit.Tailwind) return dark ? { Color: "#0a0a0a", Symbol: "#fafafa" } : { Color: "#f5f5f5", Symbol: "#171717" };
	if (theme.Kit === EWinKit.Bootstrap || theme.Kit === EWinKit.Quasar) return dark ? { Color: "#212529", Symbol: "#dee2e6" } : { Color: "#f8f9fa", Symbol: "#212529" };
	return { Color: "#ece9d8", Symbol: "#000000" };
}

/** Changes the program's look without a restart (the template's theme switch). */
export function SetProgramTheme(theme: FProgramTheme): void {
	Object.assign(look, { Tailwind: undefined }, theme);
	void chromeNative.SetChrome?.(ChromeOf(theme));
}

export function ProgramLook(): Readonly<FProgramTheme> {
	return look;
}

/**
 * Starts a program in a page: its documents in a UI manager drawn by WinUiHost in its theme, its settings, the
 * native side, then main(args). Returns the Vue app (the tests unmount it).
 */
export async function StartProgram(mount: Element, page: FProgramPage): Promise<App> {
	chromeNative = page.Native ?? NativeOf();
	const scripts = new CSUiScriptRegistry();
	const manager = new CSUiManager({ ...(page.Components ? { Widgets: ProjectWidgets(page.Components, page.ComponentsQuasar) } : {}), Manifest: page.Manifest, Scripts: scripts, Load: async (path) => {
		const text = page.Documents[path];
		if (text === undefined) throw new Error(`${path} is not among the program's documents`);
		return text;
	} });
	SetProgramTheme(page.Theme ?? DefaultProgramTheme);
	const app = createApp({
		render: () => {
			return h(WinThemeProvider, { theme: look.Theme as EWinTheme, kit: look.Kit as EWinKit, tailwind: look.Tailwind ?? null, class: "cse-program" }, () =>
				h(WinNativeFrame, { title: page.Name, always: true, controlsInMenu: page.WindowControlsInMenu === true }, () => h(WinUiHost, { manager })),
			);
		},
	});
	app.mount(mount);
	const native = chromeNative;
	await native.SetTitle(page.Name);
	const settings = new CSSettingsStorage(page.Storage ?? new CSIndexedDbBackend(`cse-program-${page.Name}`));
	await GApplication.Start({ Manifest: page.Manifest, Manager: manager, Scripts: scripts, Native: native, Settings: settings }, page.Main);
	return app;
}

/** @deprecated Use FProgramTheme. */
export type { FProgramTheme as ProgramTheme };

/** @deprecated Use FProgramPage. */
export type { FProgramPage as ProgramPage };
