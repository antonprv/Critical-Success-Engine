// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createApp, h, reactive, type App } from "vue";
import { IndexedDbBackend, SettingsStorage, type StorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { UiManager, UiScriptRegistry, WinKit, WinThemeProvider, WinTheme, WinUiHost, type TailwindTheme, type UiManifest } from "@cse/ui";
import { Application } from "./Application";
import { BrowserNative, NativeOf, type ProgramNative } from "./Native";

/** A program's look: the project's Ui.Theme (.cseproject); Quasar's own when it names none. */
export interface ProgramTheme {
	Kit: string;
	Theme: string;
	Tailwind?: TailwindTheme;
}

export interface ProgramPage {
	/** The program's name (the project's): its settings' database, the window's first title. */
	Name: string;
	Manifest: UiManifest;
	/** The documents' text, by their path in the manifest. */
	Documents: Readonly<Record<string, string>>;
	Main: (args: string[]) => void | Promise<void>;
	Theme?: ProgramTheme;
	/** The window's native side (the desktop app's preload by default). */
	Native?: ProgramNative;
	/** Where settings are kept (IndexedDB, one database per program, by default). */
	Storage?: StorageBackend;
}

export const DefaultProgramTheme: ProgramTheme = { Kit: WinKit.Bootstrap, Theme: WinTheme.XpBlue, Tailwind: { Accent: "blue", Neutral: "gray", Dark: true, Radius: "sm" } };

/** The page's look, which a program changes on the fly (SetTheme). */
const look = reactive<ProgramTheme>({ ...DefaultProgramTheme });
let chromeNative: ProgramNative = new BrowserNative();

/** The title bar follows the kit: a dark theme is not a light strip above the page. */
function ChromeOf(theme: ProgramTheme): { Color: string; Symbol: string; } {
	const dark = theme.Kit !== WinKit.Classic && theme.Tailwind?.Dark === true;
	if (theme.Kit === WinKit.Babylon) return dark ? { Color: "#222222", Symbol: "#f4f4f5" } : { Color: "#fafafa", Symbol: "#232323" };
	if (theme.Kit === WinKit.Craft) return dark ? { Color: "#535353", Symbol: "#eeeeee" } : { Color: "#f0f0f0", Symbol: "#141414" };
	if (theme.Kit === WinKit.Tailwind) return dark ? { Color: "#0a0a0a", Symbol: "#fafafa" } : { Color: "#f5f5f5", Symbol: "#171717" };
	if (theme.Kit === WinKit.Bootstrap || theme.Kit === WinKit.Quasar) return dark ? { Color: "#212529", Symbol: "#dee2e6" } : { Color: "#f8f9fa", Symbol: "#212529" };
	return { Color: "#ece9d8", Symbol: "#000000" };
}

/** Changes the program's look without a restart (the template's theme switch). */
export function SetProgramTheme(theme: ProgramTheme): void {
	Object.assign(look, { Tailwind: undefined }, theme);
	void chromeNative.SetChrome?.(ChromeOf(theme));
}

export function ProgramLook(): Readonly<ProgramTheme> {
	return look;
}

/**
 * Starts a program in a page: its documents in a UI manager drawn by WinUiHost in its theme, its settings, the
 * native side, then main(args). Returns the Vue app (the tests unmount it).
 */
export async function StartProgram(mount: Element, page: ProgramPage): Promise<App> {
	const scripts = new UiScriptRegistry();
	const manager = new UiManager({ Manifest: page.Manifest, Scripts: scripts, Load: async (path) => {
		const text = page.Documents[path];
		if (text === undefined) throw new Error(`${path} is not among the program's documents`);
		return text;
	} });
	chromeNative = page.Native ?? NativeOf();
	SetProgramTheme(page.Theme ?? DefaultProgramTheme);
	const app = createApp({
		render: () => {
			const chrome = ChromeOf(look);
			return h(WinThemeProvider, { theme: look.Theme as WinTheme, kit: look.Kit as WinKit, tailwind: look.Tailwind ?? null, class: "cse-program", style: { display: "flex", flexDirection: "column" } }, () => [
				h("header", { class: "cse-program__title", style: { height: "32px", flexShrink: 0, padding: "0 16px", lineHeight: "32px", background: chrome.Color, color: chrome.Symbol, appRegion: "drag", userSelect: "none", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", paddingRight: "calc(100% - env(titlebar-area-width, 100%) + 16px)", boxSizing: "border-box" } }, page.Name),
				h("div", { style: { flex: 1, minHeight: 0, position: "relative", overflow: "hidden" } }, [h(WinUiHost, { manager })]),
			]);
		},
	});
	app.mount(mount);
	const native = chromeNative;
	await native.SetTitle(page.Name);
	const settings = new SettingsStorage(page.Storage ?? new IndexedDbBackend(`cse-program-${page.Name}`));
	await Application.Start({ Manifest: page.Manifest, Manager: manager, Scripts: scripts, Native: native, Settings: settings }, page.Main);
	return app;
}
