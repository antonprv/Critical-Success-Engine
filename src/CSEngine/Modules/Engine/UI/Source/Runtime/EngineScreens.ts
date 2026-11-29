// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { watch, type WatchStopHandle } from "vue";
import LoadingText from "../../Content/EngineLoading.ui.json?raw";
import PauseMenuText from "../../Content/EnginePauseMenu.ui.json?raw";
import SettingsText from "../../Content/EngineSettings.ui.json?raw";
import ControlsText from "../../Content/EngineControls.ui.json?raw";
import HintsText from "../../Content/EngineHints.ui.json?raw";
import ToastsText from "../../Content/EngineToasts.ui.json?raw";
import TouchText from "../../Content/EngineTouch.ui.json?raw";
import { Actions } from "../Documents/Graph";
import { ParseLayout, type FUiLayout } from "../Documents/Layout";
import type { CSUiDocument } from "../Documents/UiDocument";
import type { CSUiManager, FUiManagerOptions } from "../Documents/UiManager";
import { CSTask } from "@cse/task";
import ConsoleText from "../../Content/EngineConsole.ui.json?raw";
import StatsText from "../../Content/EngineStats.ui.json?raw";
import type { FDevConsoleCompletion, CSDevConsoleController, FDevConsoleMode } from "../Controls/DevConsoleController";
import type { CSStatOverlayController, FStatPanel } from "../Controls/StatOverlayController";

/** The engine's own screens: UI documents a project can replace by giving its own documents these Ids. */
export const EngineMenuId = "EnginePauseMenu";
export const EngineLoadingId = "EngineLoading";
export const EngineSettingsId = "EngineSettings";
export const EngineControlsId = "EngineControls";
/** The game's hints (the HUD's lines and bars), top left. */
export const EngineHintsId = "EngineHints";
/** Toasts, bottom right. */
export const EngineToastsId = "EngineToasts";
/** Where the touch controls are (TouchControls reads it, arranging writes it). */
export const EngineTouchId = "EngineTouch";
/** The developer console of a dev build (`~`), over everything. */
export const EngineConsoleId = "EngineConsole";
/** The console's stat overlays. */
export const EngineStatsId = "EngineStats";
export const EngineDocuments: Record<string, string> = {
	[EngineMenuId]: PauseMenuText, [EngineLoadingId]: LoadingText, [EngineSettingsId]: SettingsText, [EngineControlsId]: ControlsText,
	[EngineHintsId]: HintsText, [EngineToastsId]: ToastsText, [EngineTouchId]: TouchText,
	[EngineConsoleId]: ConsoleText, [EngineStatsId]: StatsText,
};

/** How often the stat overlays are drawn again (the threads' summaries come four times a second). */
export const StatsEveryMs = 250;

/** The page's developer console (Core's DevConsole), as far as its screens need it. */
export interface IEngineConsole {
	readonly Mode: FDevConsoleMode;
	readonly Lines: readonly { Text: string; Color: string; }[];
	readonly Shown: ReadonlySet<string>;
	readonly Manager: { Variable(name: string): { Value: string; } | undefined; };
	Submit(line: string): void;
	Close(): void;
	Complete(input: string): FDevConsoleCompletion[];
	Panels(): FStatPanel[];
	OnChange(listener: () => void): () => void;
}

/** The project's documents, and the engine's screens it doesn't replace (read from the engine, not the project). */
export function WithEngineDocuments(project: Pick<FUiManagerOptions, "Manifest" | "Load" | "Widgets">): Pick<FUiManagerOptions, "Manifest" | "Load" | "Widgets"> {
	const own = new Set(project.Manifest.Documents.map((d) => d.Id));
	const engine = Object.keys(EngineDocuments).filter((id) => !own.has(id)).map((id) => ({ Id: id, Path: `engine:${id}`, Script: "" }));
	return {
		...(project.Widgets ? { Widgets: project.Widgets } : {}),
		Manifest: { ...project.Manifest, Documents: [...project.Manifest.Documents, ...engine] },
		Load: (path) => (path.startsWith("engine:") ? CSTask.FromResult(EngineDocuments[path.slice("engine:".length)]!) : project.Load(path)),
	};
}

/** A document of the project (or the engine's) by its Id, read and parsed; null when the manifest has no such Id. */
export async function LoadDocument(documents: Pick<FUiManagerOptions, "Manifest" | "Load" | "Widgets">, id: string): Promise<FUiLayout | null> {
	const entry = documents.Manifest.Documents.find((document) => document.Id === id);
	return entry ? ParseLayout(await documents.Load(entry.Path), documents.Widgets) : null;
}

type FSceneMenuEntry = { id: string; name: string; description: string; };

/** What the page offers (Core's PageUi): its menu and loading state, the game's title, the player's actions. */
export interface IEnginePage {
	readonly State: {
		loading: { visible: boolean; label: string; fraction: number; };
		menu: { visible: boolean; mode: unknown; scenes: FSceneMenuEntry[]; currentSceneId: string | null; };
		hud: { visible: boolean; lines: string[]; bars: { id: string; label: string; value: number; }[]; };
		toasts?: string[];
	};
	readonly Title: string;
	Resume(): void;
	SelectScene(sceneId: string): void;
	IsStartMenu(): boolean;
	UseDocumentScreens(): void;
	/** Calls back with the developer console once the page has one (a dev build). */
	OnConsole?(listener: (console: IEngineConsole) => void): void;
	/** The touch scheme's pause, and the scheme on or off (the game doesn't take the mouse then). */
	Pause(): void;
	SetTouchMode(enabled: boolean): void;
}

/**
 * Draws the engine's menu and loading screen as UI documents, following the page's state: the loading screen while
 * something loads, the menu (Play or Resume, the scenes) while the game waits. The player's clicks call the page's
 * actions from the click itself (taking the mouse needs a user gesture).
 */
export class CSEngineScreens {
	private _queue: CSTask = CSTask.CompletedTask;
	private _scenes: FSceneMenuEntry[] = [];
	private _closingMenu = false;
	private readonly _stops: (WatchStopHandle | (() => void))[] = [];

	public constructor(private readonly _manager: CSUiManager, private readonly _page: IEnginePage, private readonly _openSettings: () => void = () => undefined) {
		_page.UseDocumentScreens();
		this._stops.push(_manager.Events.On("shown", (id, document) => { if (id === EngineMenuId) this.WireMenuInternal(document); }));
		// The menu window's close box: the player closed the menu, back to the game (not when the page closed it).
		this._stops.push(_manager.Events.On("hidden", (id) => { if (id === EngineMenuId && !this._closingMenu) _page.Resume(); }));
		const { loading, menu, hud } = _page.State;
		this._stops.push(watch(() => [loading.visible, loading.label, loading.fraction], () => this.EnqueueInternal(() => this.DrawLoadingInternal()), { immediate: true }));
		this._stops.push(watch(() => [menu.visible, menu.mode, menu.scenes, menu.currentSceneId], () => this.EnqueueInternal(() => this.DrawMenuInternal()), { immediate: true }));
		this._stops.push(watch(() => [hud.visible, hud.lines, hud.bars, menu.visible, loading.visible], () => this.EnqueueInternal(() => this.DrawHintsInternal()), { immediate: true, deep: true }));
		this._stops.push(watch(() => _page.State.toasts, () => this.EnqueueInternal(() => this.DrawToastsInternal()), { immediate: true, deep: true }));
		_page.OnConsole?.((console) => this.WireConsoleInternal(console));
	}

	/** The console's screens follow it: its document while it is up, the stat overlays while any is on. */
	private WireConsoleInternal(console: IEngineConsole): void {
		// the document wired last: a closed console is disposed, the next ~ shows a new one to wire
		let wired: CSUiDocument | null = null;
		let timer: ReturnType<typeof setInterval> | null = null;
		const drawStats = () => this.EnqueueInternal(() => this.DrawStatsInternal(console));
		const draw = () => {
			this.EnqueueInternal(async () => {
				if (console.Mode === "closed") {
					this._manager.Hide(EngineConsoleId);
					return;
				}
				const screen = await this._manager.Show(EngineConsoleId);
				const controller = screen.Controller<CSDevConsoleController>("Console");
				if (wired !== screen) {
					wired = screen;
					controller.SetCompleter((input) => console.Complete(input));
					screen.On("Console", "submit", (line) => console.Submit(line as string));
					screen.On("Console", "close", () => console.Close());
				}
				controller.SetMode(console.Mode);
				controller.SetLines(console.Lines);
			});
			if (console.Shown.size > 0 && !timer) {
				timer = setInterval(drawStats, StatsEveryMs);
				drawStats();
			}
			else if (console.Shown.size === 0 && timer) {
				clearInterval(timer);
				timer = null;
				drawStats();
			}
		};
		this._stops.push(console.OnChange(draw), () => clearInterval(timer ?? undefined));
		draw();
	}

	private async DrawStatsInternal(console: IEngineConsole): Promise<void> {
		if (console.Shown.size === 0) {
			this._manager.Hide(EngineStatsId);
			return;
		}
		const screen = await this._manager.Show(EngineStatsId);
		screen.Controller<CSStatOverlayController>("Stats").SetPanels(console.Panels(), Number(console.Manager.Variable("t.TargetFrameTimeThreshold")?.Value ?? 1000 / 600));
	}

	public Dispose(): void {
		for (const stop of this._stops.splice(0)) stop();
	}

	private EnqueueInternal(draw: () => Promise<void>): void {
		this._queue = this._queue.then(draw).catch((error: Error) => console.error(`[UI] ${error.message}`));
	}

	private async DrawLoadingInternal(): Promise<void> {
		const { loading } = this._page.State;
		if (!loading.visible) {
			this._manager.Hide(EngineLoadingId);
			return;
		}
		const screen = await this._manager.Show(EngineLoadingId);
		screen.Controller<{ SetValue(value: number): void; }>("Progress").SetValue(FMath.Round(loading.fraction * 100));
		Actions.SetText(screen, "Title", this._page.Title);
		Actions.SetText(screen, "Status", loading.label);
	}

	private async DrawMenuInternal(): Promise<void> {
		const { menu } = this._page.State;
		if (!menu.visible) {
			this._closingMenu = true;
			this._manager.Hide(EngineMenuId);
			this._closingMenu = false;
			return;
		}
		const screen = await this._manager.Show(EngineMenuId);
		const start = this._page.IsStartMenu();
		Actions.SetText(screen, "MenuWindow", this._page.Title);
		Actions.SetText(screen, "Heading", start ? "Ready" : "Paused");
		Actions.SetText(screen, "PlayButton", start ? "Play" : "Resume");
		Actions.SetText(screen, "Hint", start ? "Click Play to take control of the mouse." : "Mouse released. Resume to keep playing, or pick another scene.");
		this._scenes = [...menu.scenes];
		// One line per scene: its name, whether it is the one playing, what it is.
		screen.Controller<{ SetItems(items: { text: string; }[]): void; }>("Scenes").SetItems(this._scenes.map((scene) => {
			const name = scene.id === menu.currentSceneId ? `${scene.name} (current)` : scene.name;
			return { text: scene.description ? `${name} - ${scene.description}` : name };
		}));
	}

	/** The HUD's lines (and bars, as "label: 40%") while the game plays. */
	private async DrawHintsInternal(): Promise<void> {
		const { hud, menu, loading } = this._page.State;
		const lines = [...hud.lines, ...hud.bars.map((bar) => `${bar.label}: ${FMath.Round(bar.value * 100)}%`)];
		if (!hud.visible || menu.visible || loading.visible || lines.length === 0) {
			this._manager.Hide(EngineHintsId);
			return;
		}
		const hints = await this._manager.Show(EngineHintsId);
		hints.Controller<{ SetItems(items: { text: string; }[]): void; }>("Lines").SetItems(lines.map((text) => ({ text })));
	}

	/** The toasts showing now (the page drops each after a while). */
	private async DrawToastsInternal(): Promise<void> {
		const toasts = this._page.State.toasts ?? [];
		if (toasts.length === 0) {
			this._manager.Hide(EngineToastsId);
			return;
		}
		const shown = await this._manager.Show(EngineToastsId);
		shown.Controller<{ SetItems(items: string[]): void; }>("Toasts").SetItems([...toasts]);
	}

	private WireMenuInternal(screen: CSUiDocument): void {
		screen.On("PlayButton", "click", () => this._page.Resume());
		screen.On("SettingsButton", "click", () => this._openSettings());
		screen.On("Scenes", "selection-change", (indices) => {
			const scene = this._scenes[(indices as number[])[0]!];
			if (scene) this._page.SelectScene(scene.id);
		});
	}
}

export { CSEngineScreens as EngineScreens };

/** @deprecated Use IEngineConsole. */
export type { IEngineConsole as EngineConsole };

/** @deprecated Use IEnginePage. */
export type { IEnginePage as EnginePage };
