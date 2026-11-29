// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Module, CSModuleManager } from "@cse/core/modules";
import { createApp, h, type App } from "vue";
import { BuiltInWidgets } from "../Documents/Widgets";
import { RegisterProjectComponent } from "../Documents/ProjectComponents";
import WinNativeFrame from "../Components/WinNativeFrame.vue";
import WinThemeProvider from "../Components/WinThemeProvider.vue";
import { ThemeOfProject } from "../Core/ThemeMemory";
import { CSUiManager, type FUiManagerOptions } from "../Documents/UiManager";
import WinUiHost from "../Documents/WinUiHost.vue";
import type { IUiChannels } from "./GameUi";
import { EngineScreens, EngineTouchId, LoadDocument, WithEngineDocuments, type IEnginePage } from "./EngineScreens";
import { ControlsScreen, EngineControlsId } from "./ControlsScreen";
import { SettingsScreen } from "./SettingsScreen";
import { TouchControls } from "./TouchControls";
import WinTouchOverlay from "./WinTouchOverlay.vue";
import { UiHostBridge } from "./UiHostBridge";
import { CSIndexedDbBackend, CSSettingsStorage } from "@cse/core/Engine/Storage/SettingsStorage";
import { ConfigureQuasarStorage } from "../Quasar/QuasarServices";

/** Where Quasar's LocalStorage keeps a game's page-side data: a CSSettingsStorage of its own (the game's lives in its worker). */
export const QuasarStorageDatabase = "cse-ui-quasar";

/** What the page's Engine module offers this module: its channels and the project's UI documents. */
type IUiPageEngine = Module & {
	Channels: IUiChannels;
	ProjectUi: Pick<FUiManagerOptions, "Manifest" | "Load"> & { Theme?: Parameters<typeof ThemeOfProject>[0]; Components?: Record<string, () => Promise<{ default: unknown; Quasar?: boolean; }>>; };
	PageUi?: IEnginePage | null;
};

/** The UI plugin's page module: draws the project's UI documents over the game and runs the game's commands on them. */
export default class UiHostModule extends Module {
	public Manager!: CSUiManager;
	private _bridge!: UiHostBridge;
	private _screens: EngineScreens | null = null;
	private _settings!: SettingsScreen;
	private _controls!: ControlsScreen;
	private _touch: TouchControls | null = null;
	private _app!: App;
	private _element!: HTMLElement;

	public override StartupModule(): void {
		const engine = CSModuleManager.Get().GetModuleChecked<IUiPageEngine>("Engine");
		// Quasar's LocalStorage (documents and their scripts may use it) keeps its data in a CSSettingsStorage.
		const storage = new CSSettingsStorage(new CSIndexedDbBackend(QuasarStorageDatabase));
		void storage.Open().then(() => ConfigureQuasarStorage(storage));
		// The project's documents, and the engine's own screens it doesn't replace.
		const widgets = BuiltInWidgets.Extend();
		const ready = Promise.all(Object.entries(engine.ProjectUi.Components ?? {}).map(async ([path, load]) => {
			const module = await load();
			RegisterProjectComponent(widgets, path, module.default as Parameters<typeof RegisterProjectComponent>[2], module.Quasar);
		}));
		const documents = WithEngineDocuments({ ...engine.ProjectUi, Widgets: widgets, Load: async (path) => { await ready; return engine.ProjectUi.Load(path); } });
		this.Manager = new CSUiManager(documents);
		this._bridge = new UiHostBridge(this.Manager, engine.Channels);
		// The engine's menu and loading screen, drawn as documents (on a page that offers them).
		// Arrange touch: the controls screen steps aside while the touch controls are arranged, and comes back on Done.
		this._controls = new ControlsScreen(this.Manager, engine.Channels, undefined, () => {
			this.Manager.Hide(EngineControlsId);
			this._touch?.StartArranging(() => this._controls.Open());
		});
		this._settings = new SettingsScreen(this.Manager, engine.Channels, () => this._controls.Open());
		this._screens = engine.PageUi ? new EngineScreens(this.Manager, engine.PageUi, () => this._settings.Open()) : null;
		// The touch scheme over the game (on a page that offers its menu and pause).
		this._touch = engine.PageUi ? new TouchControls(engine.Channels, engine.PageUi) : null;
		// its places: the EngineTouch document (the project's copy, else the engine's)
		const placing = this._touch;
		if (placing) void LoadDocument(documents, EngineTouchId).then((layout) => placing.UseDocument(layout!));

		// A layer over the game canvas, under the engine's own menus and HUD (#ui) when they are there.
		this._element = document.createElement("div");
		this._element.className = "cse-ui-host";
		this._element.style.cssText = "position: fixed; inset: 0; pointer-events: none; z-index: 1;";
		const engineUi = document.getElementById("ui");
		if (engineUi) document.body.insertBefore(this._element, engineUi);
		else document.body.appendChild(this._element);
		const touch = this._touch;
		// the project's theme (its .cseproject's Ui.Theme), else the engine's
		const look = ThemeOfProject(engine.ProjectUi.Theme);
		const canvas = document.querySelector<HTMLCanvasElement>("#gameCanvas");
		this._app = createApp({
			render: () => h(WinThemeProvider, { theme: look.Theme, kit: look.Kit, tailwind: look.Tailwind, style: { background: "transparent" } }, () => h(WinNativeFrame, { title: engine.PageUi?.Title ?? document.title, canvas }, () => [h(WinUiHost, { manager: this.Manager }), touch ? h(WinTouchOverlay, { touch }) : null])),
		});
		this._app.mount(this._element);
	}

	public override ShutdownModule(): void {
		this._bridge.Dispose();
		this._screens?.Dispose();
		this._settings.Dispose();
		this._controls.Dispose();
		this._touch?.Dispose();
		this._app.unmount();
		this._element.remove();
	}
}

export { UiHostModule };

/** @deprecated Use UiHostModule. */
export { UiHostModule as CSUiHostModule };
