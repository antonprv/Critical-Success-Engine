// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell, WebContentsView, type WebContents } from "electron";
import { release } from "node:os";
import { join, resolve } from "node:path";
import { AuthoringWindowOptions, FileLog, RegisterWindowChrome } from "../../../../Modules/Common/DesktopShell/Source/Index";
import { pathToFileURL } from "node:url";
import { RegistryPath } from "../../../../Core/BuildTools/Projects.ts";
import { EngineWindowIcon } from "../../../../Core/BuildTools/EngineIcons";
import { CSDesignerService } from "./DesignerService";
import { HoldEditorCloseForLogDrain } from "./EditorLogClose";
import { CSEditorHost } from "./EditorHost";
import { CoreDirectory, EditorDirectory, EngineRoot, TemplatesDirectory } from "./EnginePaths";
import { CSLightingBakePreference } from "./LightingBakePreference";
import { RegisterDesignerIpc, RegisterLightingBakeIpc, RegisterProjectIpc, RegisterSolutionIpc, type TIpcResult } from "./Ipc";
import { CSProjectRunner, IsProgram } from "./ProjectRunner";
import { CSProjectsService } from "./ProjectsService";
import { CSSolutionService } from "./SolutionService";

/**
 * The desktop app's main process: the editor's programs in windows of the operating system. It starts on the project
 * browser; a project opens in the editor's own window, or in the UI Designer's. Where things are is found from this built file
 * (Intermediate/Programs/Desktop/main.cjs, or the packaged file in Binaries/Programs) and can be overridden for development and tests:
 * CSE_PROJECT_BROWSER_URL, CSE_UI_DESIGNER_URL, CSE_EDITOR_URL (dev servers), CSE_EDITOR_DIR, CSE_TEMPLATES_DIR, CSE_PROJECTS_REGISTRY.
 * Started with --ui-designer, it opens the UI designer on its own (it asks which project the UI is for).
 */
const Binaries = join(__dirname, "../..");
const Engine = EngineRoot({
	Packaged: app.isPackaged,
	Binaries,
	PortableDirectory: process.env["PORTABLE_EXECUTABLE_DIR"],
	AppImage: process.env["APPIMAGE"],
	Executable: app.getPath("exe"),
	Override: process.env["CSE_ENGINE_ROOT"],
});
const option = (name: string): string | undefined => {
	const at = process.argv.indexOf(name);
	return at < 0 ? undefined : process.argv[at + 1];
};
if (option("--cse-profile")) app.setPath("userData", resolve(option("--cse-profile")!));
const log = FileLog(app.getPath("userData"));
const Page = (variable: string, built: string): string => process.env[variable] ?? pathToFileURL(join(Binaries, built)).href;

function Window(title: string, url: string, width = 900, height = 620): BrowserWindow {
	Menu.setApplicationMenu(null);
	const window = new BrowserWindow({
		title, width, height, show: true,
		backgroundColor: "#222222",
		icon: join(__dirname, "assets", EngineWindowIcon(process.platform)),
		...AuthoringWindowOptions(process.platform),
		webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
	});
	window.setMenuBarVisibility(false);
	if (process.argv.includes("--cse-smoke")) {
		window.webContents.once("did-finish-load", () => setTimeout(() => {
			void window.webContents.executeJavaScript('document.querySelector(".win-root") !== null').then((ready: boolean) => {
				log(ready ? "smoke: ok" : "smoke: UI did not start");
				app.exit(ready ? 0 : 1);
			});
		}, Number(option("--cse-smoke") ?? 5) * 1000));
		window.webContents.once("did-fail-load", () => app.exit(1));
	}
	void window.loadURL(url);
	return window;
}

/** The UI designer in a window of its own: on a project, or (none given) asking which one. */
function OpenDesigner(file: string | null): void {
	const url = new URL(Page("CSE_UI_DESIGNER_URL", "Modules/Editor/UIDesigner/index.html"));
	if (file !== null) url.searchParams.set("project", file);
	Window("UI Designer", url.href);
}

/** The editor in a window of its own. A preset URL is a server that is already running; otherwise Vite starts on the project's folder. */
function OpenEditorWindow(url: string, onClosed: () => void): void {
	const editor = Window("Editor", url, 1440, 900);
	HoldEditorCloseForLogDrain(editor, ipcMain);
	editor.once("closed", onClosed);
}

type FDesignerPlayerLaunch = { layout: string; theme: unknown; bounds: { x: number; y: number; width: number; height: number; }; run?: number; viewport?: { width: number; height: number; }; };

type FDesignerPlayerSlot = { view: WebContentsView; loaded: boolean; pending: FDesignerPlayerLaunch | null; };

const players = new Map<number, FDesignerPlayerSlot>();

function DesignerPlayerPage(): string {
	const custom = process.env["CSE_UI_DESIGNER_URL"];
	if (custom !== undefined) {
		const url = new URL(custom);
		url.pathname = url.pathname.replace(/index\.html$/, "player.html");
		return url.href;
	}
	return pathToFileURL(join(Binaries, "Modules/Editor/UIDesigner/player.html")).href;
}

async function PlayerAnswer<T>(work: () => T | Promise<T>): Promise<TIpcResult<T>> {
	try {
		return { ok: true, value: await work() };
	} catch (error) {
		return { ok: false, error: (error as Error).message };
	}
}

/** Embeds a player WebContentsView in the designer window (Play): a separate renderer running the layout snapshot. */
function RegisterDesignerPlayerIpc(): void {
	RegisterWindowChrome(ipcMain, (sender) => BrowserWindow.fromWebContents(sender as WebContents), process.platform, release(), (window) => screen.getDisplayMatching(window.getBounds()).bounds, (window) => screen.getDisplayMatching(window.getBounds()).workArea, true);
	const preload = join(__dirname, "preload.cjs");
	ipcMain.handle("designer:player-open", (event, payload: FDesignerPlayerLaunch) => PlayerAnswer(async () => {
		const parent = BrowserWindow.fromWebContents(event.sender);
		if (parent === null) throw new Error("No designer window");
		let slot = players.get(parent.id);
		if (slot === undefined) {
			const view = new WebContentsView({
				webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
			});
			parent.contentView.addChildView(view);
			slot = { view, loaded: false, pending: payload };
			players.set(parent.id, slot);
			view.webContents.once("did-finish-load", () => {
				slot!.loaded = true;
				view.webContents.send("designer:player-layout", slot!.pending);
				slot!.pending = null;
			});
			parent.once("closed", () => {
				const cached = players.get(parent.id);
				players.delete(parent.id);
				cached?.view.webContents.close();
			});
			await view.webContents.loadURL(DesignerPlayerPage());
		} else if (slot.loaded) {
			slot.view.webContents.send("designer:player-layout", payload);
		} else {
			slot.pending = payload;
		}
		slot.view.setBounds(payload.bounds);
		slot.view.setVisible(true);
	}));
	ipcMain.handle("designer:player-close", (event) => PlayerAnswer(() => {
		const parent = BrowserWindow.fromWebContents(event.sender);
		if (parent === null) return;
		players.get(parent.id)?.view.setVisible(false);
	}));
}

export function StartDesktop(): void {
	const service = new CSProjectsService({
		Registry: RegistryPath(),
		TemplatesDirectory: process.env["CSE_TEMPLATES_DIR"] ?? TemplatesDirectory(Engine),
		// where "CSE Projects" goes (the user's home; the end-to-end tests give a sandbox: HOME alone isn't Windows' home)
		...(process.env["CSE_HOME"] ? { Home: process.env["CSE_HOME"] } : {}),
	});
	let browser: BrowserWindow | null = null;
	// Running and building projects: the Core (the engine's Vite project) builds whichever .cseproject it is told to.
	const runner = new CSProjectRunner({
		CoreDirectory: process.env["CSE_CORE_DIR"] ?? CoreDirectory(Engine),
		RuntimeLogSessions: true,
		Open: (url) => shell.openExternal(url),
	});
	// Solution Explorer's files (S6-20): deletes go to the recycle bin.
	const solution = new CSSolutionService({ Trash: (path) => shell.trashItem(path) });
	const editor = new CSEditorHost({
		Directory: process.env["CSE_EDITOR_DIR"] ?? EditorDirectory(Engine),
		Open: OpenEditorWindow,
		PrepareGame: async (file) => { if (!IsProgram(file)) await runner.PrepareGamePreview(file); },
		ReleaseGame: (file) => runner.ReleaseGamePreview(file),
		ReportGamePreparationError: (file, error) => log("Game preview preparation failed for " + file + ": " + String(error)),
		PresetUrl: process.env["CSE_EDITOR_URL"] || undefined,
	});
	app.on("before-quit", () => {
		runner.Dispose();
		solution.Dispose();
		editor.Dispose();
	});
	RegisterLightingBakeIpc(ipcMain, new CSLightingBakePreference(app.getPath("userData")));
	RegisterProjectIpc(ipcMain, service, {
		PickFolder: async () => {
			const result = await dialog.showOpenDialog(browser!, { properties: ["openDirectory", "createDirectory"] });
			return result.canceled ? null : result.filePaths[0] ?? null;
		},
		PickProjectFile: async () => {
			const result = await dialog.showOpenDialog(browser!, { properties: ["openFile"], filters: [{ name: "CSE project", extensions: ["cseproject"] }] });
			return result.canceled ? null : result.filePaths[0] ?? null;
		},
		OpenInDesigner: async (file) => {
			OpenDesigner(file);
		},
		OpenInEditor: (file) => editor.Open(file),
	}, runner, (event, file) => {
		const frame = event.senderFrame;
		return !!frame && frame === event.sender.mainFrame && editor.OwnsPage(file, frame.url);
	});
	RegisterDesignerIpc(ipcMain, new CSDesignerService());
	RegisterDesignerPlayerIpc();
	RegisterSolutionIpc(ipcMain, solution);
	app.on("window-all-closed", () => app.quit());
	void app.whenReady().then(() => {
		if (process.argv.includes("--ui-designer")) OpenDesigner(option("--project") ?? process.argv.find((arg) => arg.endsWith(".cseproject")) ?? null);
		else browser = Window("Critical Success Engine - Projects", Page("CSE_PROJECT_BROWSER_URL", "Modules/Editor/ProjectBrowser/index.html"));
	});
}

StartDesktop();
