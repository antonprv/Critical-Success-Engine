// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Form, ProgramLook, SetProgramTheme, type ProgramTheme } from "@cse/program";
import {
	ToolThemeIndex, ToolThemes,
	MessageBoxButtons, MessageBoxResult, ParseLayout, WinKit, type UiDocument, type ButtonController, type LabelController, type MenuController, type MenuItem, type SplitController, type StatusBarController, type TextBoxController, type WindowController,
} from "@cse/ui";
import type { JsonValue } from "@cse/core/Engine/Storage/SettingsStorage";
import { PluginCatalog } from "../../../Modules/Shell/Source/PluginCatalog";
import type { EditorPluginHost, PluginTab } from "../../../Modules/Shell/Source/EditorPlugin";
import { EditorSession, SampleContent, SampleSource } from "../../../Modules/SceneEdit/Source/Session";
import { CreateDraft } from "../../../Modules/ContentBrowser/Source/Factories";
import { FolderIndex, type FolderSnapshot } from "../../../Modules/ContentBrowser/Source/Folders";
import { DiagnoseImport } from "../../../Modules/ContentBrowser/Source/ImportDiagnostics";
import { ImportModel, ImportModelFolder, LoadFolderStore, RenameEntry, SaveFolderStore, SaveNewFile, SaveNewFolder } from "../../../Modules/ContentBrowser/Source/ProjectClient";
import { DocumentWidgets, type TypeBody } from "../ProjectServe";
import type { PreviewEdit } from "../../../Modules/SceneEdit/Source/PreviewGizmo";
import type { SceneCommand } from "../UIComponents/SceneContextMenu";
import { OpenSceneDocument, SceneDocument, type SceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import { MatchLivePoses, ReadLiveSnapshot, type LiveSceneEntity } from "../../../Modules/SceneEdit/Source/LivePoses";
import { ReadManifestId, ReadSceneSource } from "../../../Modules/SceneEdit/Source/SceneSource";

import { Preferences } from "./Preferences";
import { EditorPluginsPath, PluginSettingsFile, type PluginPreference } from "./ProjectPlugins";
import { FocusModal } from "./ModalFocus";
import toolWindowText from "../Content/UI/ToolWindow.ui.json?raw";

/** The shell that is on screen, so the page can hand it a project after startup. */
export let ActiveEditor: EditorForm | null = null;

function RememberEditor(form: EditorForm): void {
	ActiveEditor = form;
}

/** Every tool theme, in the shared order. */
export const Themes: { Label: string; Theme: ProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

export const CraftDark = Themes.findIndex((theme) => theme.Label === "Craft (dark)");
const BabylonDark = Themes.findIndex((theme) => theme.Label === "Babylon (dark)");

/** Scene and Game stay in the Editor workspace. */
export const WorkTabs = [
	{ Id: "scene", Label: "Scene", Button: "BtnScene", Page: "PageScene" },
	{ Id: "game", Label: "Game", Button: "BtnGame", Page: "PageGame" },
] as const;

/** Editor, UI Designer and Code. The centered buttons hide when only Editor is on. */
export const Workspaces = [
	{ Id: "edit", Label: "Editor", Button: "BtnEditor", Window: "EditSpace", Setting: "" },
	{ Id: "design", Label: "UI Designer", Button: "BtnDesign", Window: "DesignSpace", Setting: "Editor.Workspace.Design" },
	{ Id: "code", Label: "Code", Button: "BtnCode", Window: "CodeSpace", Setting: "Editor.Workspace.Code" },
] as const;

/** Tabs along the bottom of the content browser. */
export const BrowserTabs = [
	{ Id: "content", Label: "Content", Button: "BtnContent", Page: "PageContent" },
	{ Id: "source", Label: "Source", Button: "BtnSource", Page: "PageSource" },
] as const;

const Panels = ["GraphWindow", "ContentWindow", "WorkWindow", "InspectorWindow"] as const;
const Splits = ["EditDock", "CenterSplit", "PreviewSplit", "SpaceSplit"] as const;
const Transport = ["BtnStop", "BtnPause", "BtnPlay"] as const;

/** A saved arrangement of the dock. Default is the layout the document opens with. */
export interface LayoutPreset {
	Name: string;
	Splits: Record<string, number[]>;
	Hidden: string[];
	Console: boolean;
}

interface CodeSurface {
	SetProp(key: string, value: string | boolean): void;
	Properties: Record<string, unknown>;
}

interface ProjectProp {
	SetProp(key: string, value: string | boolean | PreviewPauseRequest | PreviewPoseRequest | null): void;
}

type PlayState = "stopped" | "starting" | "open";
type PreviewPauseRequest = { id: number; paused: boolean };
type PreviewPoseRequest = { id: number };

/**
 * The editor shell. Workspace buttons sit in the center of the menu.
 * The console dock is the bottom of the center column. Layouts can be saved.
 */
export class EditorForm extends Form {
	private _space = "edit";
	private _toolDocument: UiDocument | null = null;
	private _toolPluginId = "";
	private _codePath = "";
	private _play: PlayState = "stopped";
	private _playRequest = 0;
	private _previewPaused: boolean | null = null;
	private _pauseId = 0;
	private _pauseRequest: PreviewPauseRequest | null = null;
	private _poseId = 0;
	private _poseRequest: PreviewPoseRequest | null = null;
	private _poseTimer: ReturnType<typeof setTimeout> | undefined;
	private _liveSceneId: string | null = null;
	private _liveOrder: LiveSceneEntity[] | null = null;
	private _liveOverlay = false;
	private _projectFile: string | null = null;
	private _projectVersion = 0;
	private _console = false;
	private readonly _consoleLines: string[] = [];
	private _layout = "Default";
	private _session = new EditorSession();
	private _content = SampleContent;
	private _source = SampleSource;
	private _browser: "content" | "source" = "content";
	private readonly _folders = new FolderIndex();
	private _designPath = "";
	private _saveRequest = 0;
	private _renameRequest = 0;
	private _cameraRequest = 0;
	private _snap = false;
	private _sceneFile: SceneDocument | null = null;
	private _openSceneRequest = 0;
	private _types: TypeBody[] = [];
	private readonly _keys = new AbortController();
	private _pluginTab: PluginTab | null = null;
	private _pluginTabOwner = "";
	private _projectPlugins = PluginSettingsFile();
	private _pluginSettingsLoaded = false;
	private readonly _loadedPlugins = new Set<string>();
	private _default: LayoutPreset = { Name: "Default", Splits: {}, Hidden: [], Console: false };
	private get Menu(): MenuController { return this.Widget<MenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[BabylonDark]!.Label), BabylonDark);
		SetProgramTheme(Themes[theme]!.Theme);
		this.ApplyFontSize();
		this._default = this.Capture("Default");
		this.Widget<ProjectProp>("DesignerHost").SetProp("themeIndex", String(theme));
		this.SetConsoleVisible(false);
		this.On("DesignerHost", "theme", (value) => this.ChooseTheme(Number(value)));
		this.On("DesignerHost", "command", (id) => { const item = this.Menu.Find(String(id)); if (item) this.OnMenu(item); });
		this.On("ClearConsole", "click", () => {
			this._consoleLines.length = 0;
			this.Widget<TextBoxController>("PageConsole").SetValue("");
		});
		this.On("Menu", "invoke", (item) => this.OnMenu(item as MenuItem));
		for (const name of Panels) this.On(name, "close", () => this.SyncPanel(name));
		for (const tab of WorkTabs) this.On(tab.Button, "click", () => this.ShowTab(tab.Id));
		for (const tab of BrowserTabs) this.On(tab.Button, "click", () => this.ShowBrowser(tab.Id));
		for (const space of Workspaces) this.On(space.Button, "click", () => this.ShowWorkspace(space.Id));
		this.On("BtnPlugin", "click", () => { if (this._pluginTab) this.ShowWorkspace(this._pluginTab.Id); });
		this.On("BtnConsole", "click", () => this.ToggleConsole());
		this.On("CodeHost", "message", (message) => this.Status(String(message)));
		this.On("BtnPlay", "click", () => void this.Play());
		this.On("BtnPause", "click", () => this.Pause());
		this.On("GameHost", "previewReady", () => {
			if (this._play !== "open") return;
			this._previewPaused = false;
			this.ClearPauseRequest();
			this.SyncPlay();
			this.RememberLiveScene();
			this.RequestLivePoses(true);
		});
		this.On("GameHost", "previewResult", (result) => this.FinishPause(result as { id: number; ok: boolean }));
		this.On("GameHost", "previewPoses", (result) => this.FinishLivePoses(result as { id: number; snapshot: unknown }));
		this.On("BtnStop", "click", () => this.Stop());
		this.On("BtnMove", "click", () => this.SetTool("move"));
		this.On("BtnSelect", "click", () => this.SetTool("select"));
		this.On("BtnFreeflow", "click", () => this.SetTool("freeflow"));
		this.On("BtnBackground", "click", () => {
			const button = this.Widget<ButtonController>("BtnBackground");
			button.IsDefault = !button.IsDefault;
			this.Widget<ProjectProp>("ViewportHost").SetProp("editorBackground", button.IsDefault);
		});
		this.On("BtnRotate", "click", () => this.SetTool("rotate"));
		this.On("BtnScale", "click", () => this.SetTool("scale"));
		this.On("BtnWorld", "click", () => this.SetSpace("world"));
		this.On("BtnLocal", "click", () => this.SetSpace("local"));
		const toggleSnap = (): void => {
			this._snap = !this._snap;
			this.Widget<ButtonController>("BtnSnap").IsDefault = this._snap;
			this.Widget<ProjectProp>("ViewportHost").SetProp("snap", this._snap);
		};
		this.On("BtnSnap", "click", toggleSnap);
		this.On("ViewportHost", "toggleSnap", toggleSnap);
		this.On("ViewportHost", "tool", (tool) => this.SetTool(String(tool)));
		this.On("BtnFocus", "click", () => this.FramePreview("selection"));
		this.On("BtnFrameAll", "click", () => this.FramePreview("scene"));
		this.On("GraphList", "select", (name) => this.SelectEntity(String(name)));
		this.On("SceneMap", "select", (name) => this.SelectEntity(String(name)));
		this.On("SceneMap", "move", (payload) => {
			if (this._liveOverlay) return;
			this.MoveEntity(String(payload));
		});
		this.On("ViewportHost", "select", (name) => this.SelectEntity(String(name)));
		this.On("ViewportHost", "transform", (payload) => {
			if (this._liveOverlay) return;
			this.EditPreview(JSON.parse(String(payload)) as PreviewEdit);
		});
		this.On("ViewportHost", "undo", () => this.Undo());
		this.On("ViewportHost", "redo", () => this.Redo());
		for (const widget of ["GraphList", "ViewportHost"]) {
			this.On(widget, "sceneCommand", (command) => this.RunSceneCommand(command as SceneCommand));
		}
		this.On("SceneMap", "nudge", (payload) => {
			if (this._liveOverlay) return;
			this.Nudge(String(payload));
		});
		this.On("SceneMap", "delete", () => this.DeleteEntity());
		this.On("GraphList", "delete", () => this.DeleteEntity());
		this.On("GraphList", "create", () => this.AddEntity());
		this.On("SceneMap", "create", () => this.AddEntity());
		this.On("GraphList", "duplicate", () => this.DuplicateEntity());
		this.On("SceneMap", "duplicate", () => this.DuplicateEntity());
		this.On("GraphList", "undo", () => this.Undo());
		this.On("SceneMap", "undo", () => this.Undo());
		this.On("GraphList", "redo", () => this.Redo());
		this.On("SceneMap", "redo", () => this.Redo());
		this.On("GraphList", "order", (delta) => this.OrderSelection(String(delta)));
		this.On("SceneMap", "order", (delta) => this.OrderSelection(String(delta)));
		this.On("GraphList", "copy", () => this.CopyEntity());
		this.On("SceneMap", "copy", () => this.CopyEntity());
		this.On("GraphList", "cut", () => this.CutEntity());
		this.On("SceneMap", "cut", () => this.CutEntity());
		this.On("GraphList", "paste", () => this.PasteEntity());
		this.On("SceneMap", "paste", () => this.PasteEntity());
		this.On("InspectorPane", "edit", (payload) => this.EditField(String(payload)));
		this.On("InspectorPane", "applyTransform", (payload) => {
			this.Status(this._session.ApplyInspectorTransform(JSON.parse(String(payload)) as Record<string, string>));
			this.ShowEntity();
			this.SyncHistory();
		});
		this.On("InspectorPane", "reset", () => {
			this.Status(this._session.ResetTransform());
			this.ShowEntity();
			this.SyncHistory();
		});
		this.On("InspectorPane", "add", (name) => this.AddToSelection(String(name)));
		this.On("InspectorPane", "remove", (type) => this.RemoveFromSelection(String(type)));
		this.On("InspectorPane", "undo", () => this.Undo());
		this.On("InspectorPane", "redo", () => this.Redo());
		this.On("InspectorPane", "append", (declared) => this.AppendList(String(declared)));
		this.On("InspectorPane", "drop", (declared) => this.DropListItem(String(declared)));
		this.On("GraphList", "drop", (path) => this.DropScript(String(path)));
		this.On("GraphList", "reparent", (payload) => {
			if (this._liveOverlay) return;
			const { Name, Parent } = JSON.parse(String(payload)) as { Name: string; Parent: string; };
			this.ReparentEntity(Name, Parent);
		});
		this.On("SceneMap", "drop", (path) => this.DropScript(String(path)));
		this.On("BrowserList", "open", (path) => this.OpenPath(String(path)));
		this.On("BrowserList", "rename", (payload) => this.RenameBrowserEntry(String(payload)));
		this.On("BrowserList", "create", (payload) => this.CreateBrowserItem(String(payload)));
		this.On("BrowserList", "import", (payload) => void this.ImportBrowserItem(payload));
		this.On("BrowserList", "importFolder", (payload) => void this.ImportModelFolder(payload));
		this.On("BrowserList", "place", (path) => this.PlaceModel(String(path)));
		this.On("BrowserList", "color", (payload) => this.ColorFolder(String(payload)));
		this.On("BrowserList", "reset", (path) => this.ResetFolderColor(String(path)));
		this.ShowBrowser("content");
		this.LoadPlugins();
		this.BuildMenu(theme);
		this.ApplyWorkspaces();
		this.ShowTab("scene");
		const saved = this.Settings.Get("Editor.Layout", "Default");
		if (typeof saved === "string" && saved !== "Default") this.ApplyLayout(saved);
		this.SyncPlay();
		this.ShowEntity();
		this.ApplyDesignQuery();
		RememberEditor(this);
		window.addEventListener("keydown", (event) => {
			if (ActiveEditor !== this || this.Document.Dialogs?.Open.length || this._space !== "edit" || !(event.ctrlKey || event.metaKey) || event.code !== "KeyS") return;
			event.preventDefault();
			void this.SaveScene();
		}, { signal: this._keys.signal });
	}

	public override OnDisposed(): void { this._keys.abort(); for (const plugin of PluginCatalog) if (this._loadedPlugins.has(plugin.Id)) plugin.close(this.PluginHost(plugin.Id)); this._loadedPlugins.clear(); }

	private BuildMenu(theme: number): void {
		const layouts = this.Layouts();
		this.Menu.Items.splice(0, this.Menu.Items.length,
			{ Id: "file", Label: "&File", Items: [
				{ Id: "open", Label: "&Open project...", Shortcut: "Ctrl+O", Disabled: true },
				{ Id: "save-code", Label: "&Save", Shortcut: "Ctrl+S", Disabled: this._space !== "code" && !(this._space === "edit" && this._sceneFile) },
				{ Id: "scene-text", Label: "Scene as &text" },
				{ Id: "design-window", Label: "Designer &window", Disabled: this._designPath === "" },
			] },
			{ Id: "edit", Label: "&Edit", Items: [
				{ Id: "undo", Label: "&Undo", Shortcut: "Ctrl+Z", Disabled: !this._session.CanUndo() },
				{ Id: "redo", Label: "&Redo", Shortcut: "Ctrl+Y", Disabled: !this._session.CanRedo() },
				{ Id: "add-entity", Label: "&Add entity" },
				{ Id: "duplicate-entity", Label: "D&uplicate entity", Shortcut: "Ctrl+D", Disabled: this._session.Selected === "" },
				{ Id: "copy-entity", Label: "&Copy entity", Shortcut: "Ctrl+C", Disabled: this._session.Selected === "" },
				{ Id: "cut-entity", Label: "Cu&t entity", Shortcut: "Ctrl+X", Disabled: this._session.Selected === "" },
				{ Id: "paste-entity", Label: "&Paste entity", Shortcut: "Ctrl+V", Disabled: !this._session.CanPaste() },
				{ Id: "delete-entity", Label: "&Delete entity", Shortcut: "Delete", Disabled: this._session.Selected === "" },
				{ Id: "preferences-sep", Label: "", Separator: true },
				{ Id: "editor-preferences", Label: "Editor &Preferences..." },
				{ Id: "project-preferences", Label: "Project Preferences..." },
			] },
			{ Id: "view", Label: "&View", Items: [
				{ Id: "layout-default", Label: "Default layout", Checkable: true, Checked: this._layout === "Default" },
				...layouts.map((preset) => ({
					Id: `layout-${preset.Name}`, Label: preset.Name, Checkable: true, Checked: preset.Name === this._layout,
				})),
				{ Id: "layout-save", Label: "Save layout" },
				{ Id: "layout-sep", Label: "", Separator: true },
				{ Id: "scene-map", Label: "Scene map", Checkable: true, Checked: false },
				...Panels.map((name) => ({
					Id: `panel-${name}`, Label: this.Widget<WindowController>(name).Title, Checkable: true,
					Checked: this.Widget<WindowController>(name).Visible,
				})),
			] },
			{ Id: "tools", Label: "&Tools", Items: [
				{ Id: "tool-design", Label: "&UI Designer..." },
				{ Id: "tool-code", Label: "&Code..." },
				...PluginCatalog.map((plugin) => ({ Id: `tool-plugin-${plugin.Id}`, Label: `${plugin.Label}...`, Disabled: !this.PluginOn(plugin.Id) })),
			] },
			{ Id: "theme", Label: "&Theme", Items: Themes.map((entry, index) => ({
				Id: `theme-${index}`, Label: entry.Label, Checkable: true, Checked: index === theme,
			})) },
		);
		this.Widget<ProjectProp>("DesignerHost").SetProp("shellMenus", JSON.stringify([
			{ Id: "edit", Label: "&Edit", Items: this.Menu.Find("edit")!.Items!.filter((item) => item.Id.includes("preferences")) },
			this.Menu.Find("tools"),
		]));
	}

	private OnMenu(item: MenuItem): void {
		if (item.Id.startsWith("theme-")) this.ChooseTheme(Number(item.Id.slice("theme-".length)));
		else if (item.Id === "scene-text") this.ShowSceneText();
		else if (item.Id === "save-code") {
			if (this._space === "edit") void this.SaveScene();
			else this.Widget<ProjectProp>("CodeHost").SetProp("saveRequest", String(++this._saveRequest));
		}
		else if (item.Id === "design-window") this.OpenDesignerWindow();
		else if (item.Id === "undo") this.Undo();
		else if (item.Id === "redo") this.Redo();
		else if (item.Id === "add-entity") this.AddEntity();
		else if (item.Id === "duplicate-entity") this.DuplicateEntity();
		else if (item.Id === "copy-entity") this.CopyEntity();
		else if (item.Id === "cut-entity") this.CutEntity();
		else if (item.Id === "paste-entity") this.PasteEntity();
		else if (item.Id === "delete-entity") this.DeleteEntity();
		else if (item.Id === "editor-preferences" || item.Id === "project-preferences") this.OpenPreferences(item.Id === "editor-preferences" ? "Editor" : "Project");
		else if (item.Id.startsWith("tool-")) this.OpenTool(item.Id.slice(5));
		else if (item.Id === "layout-default") this.ApplyLayout("Default");
		else if (item.Id === "layout-save") this.SaveLayout();
		else if (item.Id.startsWith("layout-")) this.ApplyLayout(item.Id.slice("layout-".length));
		else if (item.Id === "scene-map") this.Widget<ProjectProp>("SceneMap").SetProp("shown", item.Checked === true);
		else if (item.Id.startsWith("panel-")) this.TogglePanel(item.Id.slice("panel-".length));
	}

	private ChooseTheme(index: number): void {
		const chosen = Themes[index];
		if (!chosen) return;
		SetProgramTheme(chosen.Theme);
		this.Widget<ProjectProp>("DesignerHost").SetProp("themeIndex", String(index));
		this.Settings.Set("Editor.Theme", chosen.Label);
		for (const item of this.Menu.Find("theme")!.Items!) item.Checked = item.Id === `theme-${index}`;
		this.Code().SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Widget<ProjectProp>("CodeHost").SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Status(chosen.Label);
	}

	/** Shows Scene or Game. Play, Pause and Stop belong to Game. */
	public ShowTab(id: string): void {
		const selected = WorkTabs.find((tab) => tab.Id === id);
		if (!selected) return;
		for (const tab of WorkTabs) {
			this.Widget<LabelController>(tab.Page).SetVisible(tab.Id === "game" && tab.Id === id);
			this.Widget<ButtonController>(tab.Button).IsDefault = tab.Id === id;
		}
		for (const name of ["BtnSelect", "BtnMove", "BtnRotate", "BtnScale", "BtnWorld", "BtnLocal", "BtnSnap", "BtnFocus", "BtnFrameAll", "BtnFreeflow", "BtnBackground"]) {
			this.Widget<ButtonController>(name).SetVisible(id === "scene");
		}
		for (const name of Transport) this.Widget<ButtonController>(name).SetVisible(id === "game");
		this.Widget<ProjectProp>("SceneMap").SetProp("active", id === "scene");
		this.Widget<ProjectProp>("ViewportHost").SetProp("active", id === "scene");
		this.Widget<ProjectProp>("GameHost").SetProp("active", id === "game");
		this.Widget<WindowController>("WorkWindow").Title = id === "scene" ? "Preview" : selected.Label;
		this.SyncPlay();
	}

	/** Move, rotate or scale. The gizmo that draws this choice is still ahead. */
	public SetTool(tool: string): void {
		if (tool !== "select" && tool !== "move" && tool !== "rotate" && tool !== "scale" && tool !== "freeflow") return;
		this.Widget<ButtonController>("BtnSelect").IsDefault = tool === "select";
		this.Widget<ButtonController>("BtnFreeflow").IsDefault = tool === "freeflow";
		this.Widget<ButtonController>("BtnMove").IsDefault = tool === "move";
		this.Widget<ButtonController>("BtnRotate").IsDefault = tool === "rotate";
		this.Widget<ButtonController>("BtnScale").IsDefault = tool === "scale";
		this.Widget<ProjectProp>("ViewportHost").SetProp("tool", tool);
		this.Status(tool === "freeflow" ? "Freeflow" : tool[0]!.toUpperCase() + tool.slice(1));
	}

	/** World or local axes for the viewport tool. */
	public SetSpace(space: string): void {
		if (space !== "world" && space !== "local") return;
		this.Widget<ButtonController>("BtnWorld").IsDefault = space === "world";
		this.Widget<ButtonController>("BtnLocal").IsDefault = space === "local";
		this.Widget<ProjectProp>("ViewportHost").SetProp("space", space);
		this.Status(space === "world" ? "World" : "Local");
	}

	private FramePreview(target: "selection" | "scene"): void {
		this.Widget<ProjectProp>("ViewportHost").SetProp("cameraRequest", `${target}:${++this._cameraRequest}`);
	}

	private RunSceneCommand(command: SceneCommand): void {
		switch (command) {
			case "create": this.AddEntity(); break;
			case "focus": this.FramePreview("selection"); break;
			case "frame-all": this.FramePreview("scene"); break;
			case "duplicate": this.DuplicateEntity(); break;
			case "copy": this.CopyEntity(); break;
			case "cut": this.CutEntity(); break;
			case "paste": this.PasteEntity(); break;
			case "delete": this.DeleteEntity(); break;
			case "unparent": this.ReparentEntity(this._session.Selected, ""); break;
		}
	}

	private ReparentEntity(name: string, parent: string): void {
		this.Status(this._session.Reparent(name, parent));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Opens an isolated copy of the current game. */
	public async Play(): Promise<void> {
		if (this._play !== "stopped") return;
		const host = (window as Window & { cse?: { projects?: { PrepareGamePreview?: unknown; }; }; }).cse;
		if (!this._projectFile || typeof host?.projects?.PrepareGamePreview !== "function") {
			this.Status("Game preview is not available yet.");
			return;
		}
		const request = ++this._playRequest;
		this._play = "starting";
		this.SyncPlay();
		try {
			const url = await this.PrepareGamePreview();
			if (request !== this._playRequest) return;
			const address = new URL(url);
			if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || address.username || address.password) throw new Error("The game server returned an invalid address.");
			this.Widget<ProjectProp>("GameHost").SetProp("url", address.href);
			this._play = "open";
			this.SyncPlay();
		} catch (error) {
			if (request !== this._playRequest) return;
			this._play = "stopped";
			this.SyncPlay();
			this.Status(`Could not open game preview: ${(error as Error).message}`);
		}
	}

	public Pause(): void {
		if (this._play !== "open" || this._previewPaused === null || this._pauseRequest) return;
		const request = { id: ++this._pauseId, paused: !this._previewPaused };
		this._pauseRequest = request;
		this.Widget<ProjectProp>("GameHost").SetProp("pauseRequest", request);
		this.SyncPlay();
		this.Status(request.paused ? "Pausing game..." : "Resuming game...");
	}

	private FinishPause(result: { id: number; ok: boolean }): void {
		const request = this._pauseRequest;
		if (this._play !== "open" || !request || result.id !== request.id) return;
		this.ClearPauseRequest();
		this._previewPaused = result.ok ? request.paused : null;
		this.SyncPlay();
		this.Status(result.ok
			? request.paused ? "Game paused." : "Game resumed."
			: "Could not confirm the game state. Stop and reopen the preview.");
	}

	private ClearPauseRequest(): void {
		this._pauseRequest = null;
		this.Widget<ProjectProp>("GameHost").SetProp("pauseRequest", null);
	}

	/** The open scene file's id and entity order, captured once for this preview. */
	private RememberLiveScene(): void {
		if (this._liveOrder) return;
		const file = this._sceneFile;
		if (!file) return;
		const sceneId = ReadManifestId(file.Text);
		const read = ReadSceneSource(file.Text);
		if (!sceneId || "Error" in read) return;
		this._liveSceneId = sceneId;
		this._liveOrder = read.Entities.map((entity) => ({
			Name: entity.Name,
			...(entity.LocalId ? { LocalId: entity.LocalId } : {}),
		}));
	}

	/** Asks the running game for the next authored pose snapshot. */
	private RequestLivePoses(immediate = false): void {
		if (this._play !== "open" || this._poseRequest || this._poseTimer) return;
		const send = (): void => {
			this._poseTimer = undefined;
			if (this._play !== "open" || this._poseRequest) return;
			const request = { id: ++this._poseId };
			this._poseRequest = request;
			this.Widget<ProjectProp>("GameHost").SetProp("poseRequest", request);
		};
		if (immediate) { send(); return; }
		this._poseTimer = setTimeout(send, 50);
	}

	private FinishLivePoses(result: { id: number; snapshot: unknown }): void {
		if (this._play !== "open" || !this._poseRequest || result.id !== this._poseRequest.id) return;
		this._poseRequest = null;
		this.Widget<ProjectProp>("GameHost").SetProp("poseRequest", null);
		this.AcceptLivePoses(result.snapshot);
		this.RequestLivePoses();
	}

	/**
	 * Applies a snapshot only when it is the current scene in the saved order.
	 * A missing reply keeps the last verified overlay. A mismatch removes it.
	 */
	private AcceptLivePoses(snapshot: unknown): void {
		if (snapshot === null) return;
		this.RememberLiveScene();
		const currentId = this._sceneFile ? ReadManifestId(this._sceneFile.Text) : null;
		const parsed = ReadLiveSnapshot(snapshot);
		const order = this._liveOrder;
		const sceneId = this._liveSceneId;
		const matched = parsed && sceneId && order && currentId === sceneId
			? MatchLivePoses(parsed, sceneId, order)
			: null;
		if (!matched) { this.ClearLiveOverlay(); return; }
		this._liveOverlay = true;
		this.SetLivePoses(JSON.stringify({ hideMissing: true, poses: matched }));
	}

	/** Shows one verified pose list on the viewport, the scene map, and the hierarchy. */
	private SetLivePoses(value: string): void {
		this.Widget<ProjectProp>("ViewportHost").SetProp("livePoses", value);
		this.Widget<ProjectProp>("SceneMap").SetProp("livePoses", value);
		this.Widget<ProjectProp>("GraphList").SetProp("livePoses", value);
	}

	private ClearLiveOverlay(): void {
		this._liveOverlay = false;
		this.SetLivePoses("[]");
	}

	private ClearLiveScene(): void {
		if (this._poseTimer) clearTimeout(this._poseTimer);
		this._poseTimer = undefined;
		this._poseId++;
		this._poseRequest = null;
		this._liveSceneId = null;
		this._liveOrder = null;
		this.Widget<ProjectProp>("GameHost").SetProp("poseRequest", null);
		this.ClearLiveOverlay();
	}

	/** Leaves the game. Scene goes back to editing. */
	public Stop(): void {
		this._playRequest++;
		this._previewPaused = null;
		this.ClearPauseRequest();
		this.ClearLiveScene();
		this.Widget<ProjectProp>("GameHost").SetProp("url", "");
		this._play = "stopped";
		this.SyncPlay();
	}

	private SyncPlay(): void {
		const host = (window as Window & { cse?: { projects?: { PrepareGamePreview?: unknown; }; }; }).cse;
		this.Widget<ButtonController>("BtnPlay").SetEnabled(this._play === "stopped" && this._projectFile !== null && typeof host?.projects?.PrepareGamePreview === "function");
		this.Widget<ButtonController>("BtnStop").SetEnabled(this._play !== "stopped");
		const pause = this.Widget<ButtonController>("BtnPause");
		pause.Label = this._previewPaused ? "Resume" : "Pause";
		pause.SetEnabled(this._play === "open" && this._previewPaused !== null && !this._pauseRequest);
		this.Widget<LabelController>("PageScene").Label = "Scene";
		const tab = this.Widget<WindowController>("WorkWindow").Title === "Game" ? "game" : "scene";
		const label = this._play === "starting" ? "Starting game preview..." : "Game preview is not available yet.";
		this.Widget<LabelController>("PageGame").Label = label;
		this.Widget<LabelController>("PageGame").SetVisible(tab === "game" && this._play !== "open");
		this.Status(tab === "game" ? this._play === "starting" ? label : "Game" : "Scene");
	}

	/** One workspace fills the shell. Monaco mounts only in Code. */
	public ShowWorkspace(id: string): void {
		const plugin = this._pluginTab?.Id === id ? this._pluginTab : null;
		const selected = plugin ? null : Workspaces.find((space) => space.Id === id);
		if (!plugin && !selected) return;
		if (selected && !this.WorkspaceOn(id)) { this.OpenTool(id); return; }
		this._space = id;
		for (const space of Workspaces) {
			this.Widget<WindowController>(space.Window).SetVisible(space.Id === id);
			this.Widget<ButtonController>(space.Button).IsDefault = space.Id === id;
		}
		const pluginOn = plugin !== null;
		this.Widget<WindowController>("PluginSpace").SetVisible(pluginOn);
		this.Widget<ButtonController>("BtnPlugin").IsDefault = pluginOn;
		this.Widget<ButtonController>("BtnPlugin").SetVisible(this.PluginTabPinned());
		this.Code().SetProp("active", false);
		this.Code().SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Widget<ProjectProp>("DesignerHost").SetProp("shown", id === "design");
		this.Widget<ProjectProp>("CodeHost").SetProp("shown", id === "code");
		this.Widget<ProjectProp>("CodeHost").SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		const save = this.Menu.Find("save-code");
		if (save) save.Disabled = id !== "code" && !(id === "edit" && this._sceneFile);
		this.Status(plugin?.Label ?? selected!.Label);
	}

	/** Hides the centered buttons while Editor is the only workspace left on. */
	private ApplyWorkspaces(): void {
		const onPlugin = this.PluginTabPinned() && this._space === this._pluginTab!.Id;
		const onFixed = Workspaces.some((space) => space.Id === this._space && this.WorkspaceOn(space.Id));
		if (!onPlugin && !onFixed) this.ShowWorkspace("edit");
		const several = Workspaces.filter((space) => this.WorkspaceOn(space.Id)).length + (this.PluginTabPinned() ? 1 : 0) > 1;
		this.Widget<WindowController>("WorkspaceBar").SetVisible(several);
		for (const space of Workspaces) {
			this.Widget<ButtonController>(space.Button).SetVisible(this.WorkspaceOn(space.Id));
			this.Widget<ButtonController>(space.Button).IsDefault = space.Id === this._space;
		}
		this.Widget<ButtonController>("BtnPlugin").SetVisible(this.PluginTabPinned());
		this.Widget<ButtonController>("BtnPlugin").IsDefault = onPlugin;
		if (this._pluginTab) this.Widget<ButtonController>("BtnPlugin").Label = this._pluginTab.Label;
	}

	private WorkspaceOn(id: string): boolean {
		const space = Workspaces.find((entry) => entry.Id === id);
		return space !== undefined && (space.Setting === "" || this.Settings.Get(space.Setting, true) === true);
	}

	public OpenPreferences(kind: "Editor" | "Project"): Preferences {
		return new Preferences(this.Document, kind, {
			FontSize: Number(this.Settings.Get("Editor.FontSize", 14)),
			Palette: [
				{ Id: "Design", Label: "UI Designer", On: this.WorkspaceOn("design") },
				{ Id: "Code", Label: "Code", On: this.WorkspaceOn("code") },
				...PluginCatalog.map((plugin) => ({ Id: plugin.Id, Label: plugin.Label, On: this.PluginPinned(plugin.Id) })),
			],
			LoadPlugins: (content) => this.LoadProjectPlugins(content),
			Plugins: () => this.PluginPreferences(),
			TogglePlugin: (id, enabled) => this.SetPluginEnabled(id, enabled),
			SaveEditor: async (font, palette) => {
				this.Settings.Set("Editor.FontSize", font);
				this.Settings.Set("Editor.Workspace.Design", palette["Design"] === true);
				this.Settings.Set("Editor.Workspace.Code", palette["Code"] === true);
				for (const plugin of PluginCatalog) this.Settings.Set(`Editor.ToolPalette.${plugin.Id}`, palette[plugin.Id] === true);
				this.ApplyFontSize(); this.ApplyWorkspaces();
				await this.Settings.Flush();
			},
		});
	}

	private ApplyFontSize(): void {
		const size = Math.max(11, Math.min(24, Number(this.Settings.Get("Editor.FontSize", 14)) || 14));
		document.documentElement.style.setProperty("--editor-font-size", `${size}px`);
		this.Widget<ProjectProp>("CodeHost").SetProp("fontSize", String(size));
	}

	/** Palette visibility never determines whether a tool can be launched. */
	public OpenTool(id: string): void {
		if (id === "design" || id === "code") {
			if (this.WorkspaceOn(id)) { this.ShowWorkspace(id); return; }
			const design = id === "design";
			this.OpenToolDialog(design ? "UI Designer" : "Code", design ? "DetachedDesigner" : "DetachedCode", design ? "project:DesignerHost" : "project:CodeHost", {
				shown: true, path: design ? this._designPath : this._codePath, themeIndex: String(this.ThemeIndex()), fontSize: String(this.Settings.Get("Editor.FontSize", 14)), dark: ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true,
				...design ? { menuTarget: "" } : {},
			});
			return;
		}
		const plugin = PluginCatalog.find((entry) => entry.Id === id.replace(/^plugin-/, ""));
		if (!plugin) return;
		if (!this.PluginOn(plugin.Id)) { this.Status(`Enable ${plugin.Label} in Project Preferences.`); return; }
		if (this._pluginTab) {
			if (this.PluginPinned(plugin.Id)) this.ShowWorkspace(this._pluginTab.Id);
			else { this.OpenToolDialog(plugin.Label, "DetachedPlugin", "project:PluginSurface", { text: this._pluginTab.Text }); this._toolPluginId = plugin.Id; }
			return;
		}
		let tab: PluginTab | null = null;
		const host: EditorPluginHost = { AddTab: (value) => { tab = value; }, RemoveTab: () => undefined, Status: (text) => this.Status(text) };
		plugin.main(host);
		if (tab) {
			this.OpenToolDialog(plugin.Label, "DetachedPlugin", "project:PluginSurface", { text: (tab as PluginTab).Text });
			this._toolDocument?.Events.On("closed", () => plugin.close(host));
		} else plugin.close(host);
	}

	private OpenToolDialog(title: string, name: string, type: string, props: Record<string, string | boolean>): void {
		if (this._toolDocument && !this._toolDocument.Closed) return;
		const width = Math.max(320, Math.min(1120, window.innerWidth - 32));
		const height = Math.max(240, Math.min(800, window.innerHeight - 32));
		const layout = JSON.parse(toolWindowText);
		layout.Name = title;
		layout.Root.Width = width; layout.Root.Height = height;
		const frame = layout.Root.Children[0];
		frame.Props.Title = title;
		const content = frame.Children[0];
		content.Name = name; content.Type = type; content.Props = props;

		void this.ShowDialog(ParseLayout(JSON.stringify(layout), this.Document.Widgets)).then(() => { this._toolDocument = null; this._toolPluginId = ""; });
		this._toolDocument = this.Document.Dialogs!.Open.at(-1)!.Document!;
		// Host-only properties intentionally stay out of the designer's public schema.
		for (const [key, value] of Object.entries(props)) this._toolDocument.Controller<ProjectProp>(name).SetProp(key, value);
		const tool = this._toolDocument;
		let dirty = false;
		tool.On(name, "dirty", (value) => { dirty = value === true; });
		tool.Events.On("closing", (event) => {
			if (!dirty) return;
			event.Cancel();
			void this.MessageBox("Discard unsaved changes and close this tool?", title, MessageBoxButtons.YesNo).then((result) => {
				if (result === MessageBoxResult.Yes) { dirty = false; tool.Close(); }
			});
		});
		this._toolDocument.Controller<ButtonController>("CloseTool").Focus();
		FocusModal(this._toolDocument, "ToolRoot");
	}

	/** Loads enabled plugins from the catalog. Settings toggle them without editing this file. */
	public LoadPlugins(): void {
		for (const plugin of PluginCatalog) {
			const host = this.PluginHost(plugin.Id);
			const on = this.PluginOn(plugin.Id);
			const loaded = this._loadedPlugins.has(plugin.Id);
			if (on && !loaded) {
				plugin.main(host);
				this._loadedPlugins.add(plugin.Id);
			} else if (!on && loaded) {
				if (this._toolPluginId === plugin.Id) this._toolDocument?.Close();
				plugin.close(host);
				this._loadedPlugins.delete(plugin.Id);
			}
		}
		this.ApplyWorkspaces();
	}

	public PluginOn(id: string): boolean {
		const plugin = PluginCatalog.find((entry) => entry.Id === id);
		if (!plugin) return false;
		return this._projectPlugins.Value.Enabled[id] ?? plugin.EnabledByDefault;
	}

	public PluginPinned(id: string): boolean {
		const plugin = PluginCatalog.find((entry) => entry.Id === id);
		return this.Settings.Get(`Editor.ToolPalette.${id}`, this.Settings.Get(`Editor.Plugins.${id}`, plugin?.EnabledByDefault ?? true)) === true;
	}
	private PluginTabPinned(): boolean { return this._pluginTab !== null && this.PluginPinned(this._pluginTabOwner); }

	public PluginPreferences(): PluginPreference[] {
		return PluginCatalog.map((plugin) => ({ Id: plugin.Id, Label: plugin.Label, Version: plugin.Version ?? "", Author: plugin.Author ?? "", Enabled: this.PluginOn(plugin.Id) }));
	}

	public async LoadProjectPlugins(content: readonly string[]): Promise<void> {
		const settings = PluginSettingsFile();
		if (content.includes(EditorPluginsPath)) await settings.Load();
		this._projectPlugins = settings;
		this._pluginSettingsLoaded = true;
		this.LoadPlugins(); this.BuildMenu(this.ThemeIndex());
	}

	public async SetPluginEnabled(id: string, enabled: boolean): Promise<void> {
		if (!this._pluginSettingsLoaded) throw new Error("Open a project before changing its plugins.");
		if (!PluginCatalog.some((plugin) => plugin.Id === id) || typeof enabled !== "boolean") throw new Error("That editor plugin is not installed.");
		if (this.PluginOn(id) === enabled) return;
		const previous = this._projectPlugins.Value.Enabled[id];
		this._projectPlugins.Value.Enabled[id] = enabled;
		try { await this._projectPlugins.Save(); }
		catch (error) {
			if (previous === undefined) delete this._projectPlugins.Value.Enabled[id];
			else this._projectPlugins.Value.Enabled[id] = previous;
			throw error;
		}
		this.LoadPlugins(); this.BuildMenu(this.ThemeIndex());
	}

	/** Host surface passed to plugins. Tests call it to cover add/remove edges. */
	public PluginHost(owner = ""): EditorPluginHost {
		return {
			AddTab: (tab) => {
				this._pluginTab = tab;
				this._pluginTabOwner = owner;
				this.Widget<ProjectProp>("PluginSurface").SetProp("text", tab.Text);
				this.Widget<ButtonController>("BtnPlugin").Label = tab.Label;
				this.Widget<ButtonController>("BtnPlugin").SetVisible(true);
				this.ApplyWorkspaces();
			},
			RemoveTab: (id) => {
				if (this._pluginTab?.Id !== id) return;
				if (this._space === id) this.ShowWorkspace("edit");
				this._pluginTab = null;
				this.Widget<ProjectProp>("PluginSurface").SetProp("text", "");
				this.Widget<WindowController>("PluginSpace").SetVisible(false);
				this.Widget<ButtonController>("BtnPlugin").SetVisible(false);
				this.ApplyWorkspaces();
			},
			Status: (message) => this.Status(message),
		};
	}

	/** Shows Content or Source. Both stay at the bottom of the content browser. */
	public ShowBrowser(id: string): void {
		const selected = BrowserTabs.find((tab) => tab.Id === id);
		if (!selected) return;
		for (const tab of BrowserTabs) {
			this.Widget<LabelController>(tab.Page).SetVisible(tab.Id === id);
			this.Widget<ButtonController>(tab.Button).IsDefault = tab.Id === id;
		}
		this.Widget<ProjectProp>("BrowserList").SetProp("mode", id);
		this._browser = selected.Id;
		this.Status(selected.Label);
	}

	/** Selects one entity and shows its Expose fields. */
	public SelectEntity(name: string): void {
		if (!this._session.Select(name)) return;
		this.ShowEntity();
		this.SyncHistory();
		this.Status(name || "Selection cleared");
	}

	public EditPreview(edit: PreviewEdit): void {
		this.Status(this._session.EditWorldPreview(edit));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Moves the named entity on the Blender XY ground plane. */
	public MoveEntity(payload: string): void {
		let name = "";
		let x = Number.NaN;
		let y = Number.NaN;
		try {
			const parsed = JSON.parse(payload) as { Name?: unknown; X?: unknown; Y?: unknown; };
			name = typeof parsed.Name === "string" ? parsed.Name : "";
			x = typeof parsed.X === "number" ? parsed.X : Number.NaN;
			y = typeof parsed.Y === "number" ? parsed.Y : Number.NaN;
		} catch {
			this.Status("That position is not a number.");
			return;
		}
		if (!name || !Number.isFinite(x) || !Number.isFinite(y)) {
			this.Status("That position is not a number.");
			return;
		}
		this.Status(this._session.Move(name, x, -y));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Moves the selected entity by one step along Blender X or Y. */
	public Nudge(payload: string): void {
		let axis = "";
		let delta = Number.NaN;
		try {
			const parsed = JSON.parse(payload) as { Axis?: unknown; Delta?: unknown; };
			axis = parsed.Axis === "x" || parsed.Axis === "y" ? parsed.Axis : "";
			delta = typeof parsed.Delta === "number" ? parsed.Delta : Number.NaN;
		} catch {
			this.Status("That position is not a number.");
			return;
		}
		if (!axis || !Number.isFinite(delta)) {
			this.Status("That position is not a number.");
			return;
		}
		const mark = this._session.Marks().find((entry) => entry.Name === this._session.Selected);
		if (!mark) {
			this.Status("That entity has no position.");
			return;
		}
		const x = axis === "x" ? mark.X + delta : mark.X;
		const z = axis === "y" ? mark.Z - delta : mark.Z;
		this.Status(this._session.Move(this._session.Selected, x, z));
		this.ShowEntity();
		this.SyncHistory();
	}

	public Undo(): void {
		this.Status(this._session.Undo());
		this.ShowEntity();
		this.SyncHistory();
	}

	public Redo(): void {
		this.Status(this._session.Redo());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Moves the selected entity one step in the graph. The payload is "-1" or "1". */
	public OrderSelection(delta: string): void {
		if (delta !== "-1" && delta !== "1") {
			this.Status("That move is not a step.");
			return;
		}
		this.Status(this._session.Reorder(delta === "-1" ? -1 : 1));
		this.ShowEntity();
		this.SyncHistory();
	}

	private SyncHistory(): void {
		this.Menu.Find("undo")!.Disabled = !this._session.CanUndo();
		this.Menu.Find("redo")!.Disabled = !this._session.CanRedo();
		this.Menu.Find("duplicate-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("copy-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("cut-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("paste-entity")!.Disabled = !this._session.CanPaste();
		for (const widget of ["GraphList", "ViewportHost"]) {
			this.Widget<ProjectProp>(widget).SetProp("canPaste", this._session.CanPaste());
		}
		this.Menu.Find("delete-entity")!.Disabled = this._session.Selected === "";
	}

	/** Edits one public field. The payload is JSON with Declared and Text. */
	public EditField(payload: string): void {
		let declared = "";
		let text = "";
		try {
			const parsed = JSON.parse(payload) as { Declared?: unknown; Text?: unknown; };
			declared = typeof parsed.Declared === "string" ? parsed.Declared : "";
			text = typeof parsed.Text === "string" ? parsed.Text : "";
		} catch {
			this.Status("That field is not on this entity.");
			return;
		}
		if (!declared) { this.Status("That field is not on this entity."); return; }
		this.Status(this._session.Edit(declared, text));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** A UI document opens the designer. A script opens the Code tab. */
	public async OpenPath(path: string): Promise<void> {
		this.Status(path);
		if (path.startsWith("Source/Scenes/") && path.endsWith(".ts") && !path.endsWith(".d.ts")) {
			await this.OpenScene(path);
			return;
		}
		if (path.endsWith(".ui.json")) {
			await this.OpenDesign(path);
			return;
		}
		if (/\.(ts|cts|mts|cs|js|json|contract|cstables|csedata)$/i.test(path)) {
			await this.OpenCode(path);
			return;
		}
	}

	/** Loads a UI document into the designer workspace. */
	public async OpenDesign(path: string): Promise<void> {
		this._designPath = path;
		this.OpenTool("design");
		if (!this.WorkspaceOn("design")) return;
		try {
			const response = await fetch(`/cse-text?path=${encodeURIComponent(path)}`);
			if (!response.ok) return;
			const text = await response.text();
			this.ShowDesignText(path, text);
		} catch {
			// The designer tab still opens when the file cannot be fetched.
		}
	}

	private ShowDesignText(path: string, text: string): void {
		const document = DocumentWidgets(text);
		if (!document) return;
		this.Widget<ProjectProp>("DesignPreview").SetProp("path", path);
		this.Widget<ProjectProp>("DesignPreview").SetProp("title", document.Title);
		this.Widget<ProjectProp>("DesignPreview").SetProp("widgets", JSON.stringify(document.Widgets));
		this.Widget<ProjectProp>("DesignPreview").SetProp("layout", text);
		this.Widget<ProjectProp>("DesignerHost").SetProp("path", path);
		this._designPath = path;
		this.Menu.Find("design-window")!.Disabled = false;
		this.Status(document.Title);
	}

	/** Shows the current scene fixture text in the Code workspace. */
	public ShowSceneText(): void {
		const text = this._session.Write();
		if (!this.WorkspaceOn("code")) { this.OpenToolDialog("Scene text", "CodeSurface", "project:CodeSurface", { path: "Scene", text, language: "typescript", active: true, dark: true }); return; }
		this.OpenTool("code");
		this.Widget<ProjectProp>("CodeHost").SetProp("shown", false);
		this.Menu.Find("save-code")!.Disabled = true;
		this.Code().SetProp("path", "Scene");
		this.Code().SetProp("text", text);
		this.Code().SetProp("language", "typescript");
		this.Code().SetProp("active", true);
		this.Code().SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Status("Scene text");
	}

	/** Loads a Source file into Monaco on the Code workspace. */
	public async OpenCode(path: string): Promise<void> {
		this._codePath = path;
		this.OpenTool("code");
		if (!this.WorkspaceOn("code")) return;
		try {
			const response = await fetch(`/cse-text?path=${encodeURIComponent(path)}`);
			if (!response.ok) {
				this.Status("That file could not be opened.");
				return;
			}
			const text = await response.text();
			this.ShowCodeText(path, text);
		} catch {
			this.Status("That file could not be opened.");
		}
	}

	private ShowCodeText(path: string, text: string): void {
		this.Widget<ProjectProp>("CodeHost").SetProp("shown", true);
		this.Widget<ProjectProp>("CodeHost").SetProp("path", path);
		const language = path.endsWith(".json") ? "json"
			: path.endsWith(".ts") || path.endsWith(".cts") || path.endsWith(".mts") ? "typescript"
				: "plaintext";
		this.Code().SetProp("path", path);
		this.Code().SetProp("text", text);
		this.Code().SetProp("language", language);
		this.Code().SetProp("active", false);
		this.Code().SetProp("dark", ProgramLook().Kit !== WinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Status(path);
	}

	/** Writes one template into the selected folder. The list changes only after the file is on disk. */
	public async CreateBrowserItem(payload: string): Promise<void> {
		let kind = "";
		let itemName = "";
		let folder = "";
		try {
			const parsed = JSON.parse(payload) as { Kind?: unknown; Name?: unknown; Folder?: unknown; };
			kind = typeof parsed.Kind === "string" ? parsed.Kind : "";
			itemName = typeof parsed.Name === "string" ? parsed.Name : "";
			folder = typeof parsed.Folder === "string" ? parsed.Folder : "";
		} catch {
			this.Status("That item could not be created.");
			return;
		}
		if (!folder) folder = this._browser === "source" ? "Source/" : "Content/";
		const draft = CreateDraft(kind, itemName, folder);
		if ("Error" in draft) {
			this.Status(draft.Error);
			return;
		}
		const saved = draft.Path.endsWith("/")
			? await SaveNewFolder(draft.Path)
			: await SaveNewFile(draft.Path, draft.Text);
		if ("Error" in saved) {
			this.Status(saved.Error);
			return;
		}
		const list = draft.Root === "source" ? this._source : this._content;
		if (!list.includes(saved.Path)) {
			if (draft.Root === "source") this._source = [...this._source, saved.Path];
			else this._content = [...this._content, saved.Path];
		}
		if (saved.Path.endsWith("/")) this._folders.Set(saved.Path, "");
		this.ShowEntity();
		this.Status(saved.Path);
	}

	public async RenameBrowserEntry(payload: string): Promise<void> {
		const request = JSON.parse(payload) as { Path: string; Name: string; };
		const browser = this.Widget<ProjectProp>("BrowserList");
		const matches = (path: string): boolean => path === request.Path || (request.Path.endsWith("/") && path.startsWith(request.Path));
		const openPaths = [this._sceneFile?.Path ?? "", this._designPath, String(this.Code().Properties["path"] ?? "")];
		const result = openPaths.some(matches) ? { Error: "Close the open document before renaming it." } : await RenameEntry(request.Path, request.Name);
		if ("Path" in result) {
			const renamed = (path: string): string => matches(path) ? result.Path + path.slice(request.Path.length) : path;
			this._content = this._content.map(renamed);
			this._source = this._source.map(renamed);
			this._types = this._types.map((entry) => entry.Path ? { ...entry, Path: renamed(entry.Path) } : entry);
			if (request.Path.endsWith("/")) this._folders.Move(request.Path, result.Path);
			this.ShowEntity();
		}
		this.Status("Path" in result ? result.Path : result.Error);
		browser.SetProp("renameResult", JSON.stringify({ From: request.Path, ...result, Revision: ++this._renameRequest }));
	}

	/** Preserves a selected self-contained model in the chosen Content folder. */
	public async ImportBrowserItem(payload: unknown): Promise<void> {
		if (typeof payload === "string") { this.Status(DiagnoseImport(payload).Diagnostic); return; }
		const request = payload as { Folder?: unknown; File?: unknown } | null;
		if (typeof request?.Folder !== "string" || !(request.File instanceof File) || !request.Folder.startsWith("Content/") || !request.Folder.endsWith("/")) {
			this.Status("Choose a Content folder and a model."); return;
		}
		const path = request.Folder + request.File.name;
		this.Status("Importing model…");
		const result = await ImportModel(path, request.File);
		if ("Error" in result) { this.Status(result.Error); return; }
		if (!this._content.includes(result.Path)) this._content.push(result.Path);
		this.ShowEntity();
		this.Status(`Imported ${result.Path}`);
	}

	public PlaceModel(path: string): void {
		if (!this._sceneFile) { this.Status("Open a scene before adding a model."); return; }
		if (!this._content.includes(path)) { this.Status("Choose a model in Content."); return; }
		this.Status(this._session.PlaceModel(path));
		this.ShowEntity();
		this.SyncHistory();
	}

	public async ImportModelFolder(payload: unknown): Promise<void> {
		const request = payload as { Folder?: unknown; Files?: unknown } | null;
		if (typeof request?.Folder !== "string" || !request.Folder.startsWith("Content/") || !request.Folder.endsWith("/") || !Array.isArray(request.Files) || !request.Files.every((file) => file instanceof File)) {
			this.Status("Choose a Content folder and a model folder."); return;
		}
		this.Status("Importing model…");
		const result = await ImportModelFolder(request.Folder, request.Files);
		if ("Error" in result) { this.Status(result.Error); return; }
		for (const path of result.Files) if (!this._content.includes(path)) this._content.push(path);
		this.ShowEntity();
		this.Status(`Imported ${result.Path}`);
	}

	/** Stores a folder color and writes the project metadata. A file cannot take a color. */
	public async ColorFolder(payload: string): Promise<void> {
		let path = "";
		let color = "";
		try {
			const parsed = JSON.parse(payload) as { Path?: unknown; Color?: unknown; };
			path = typeof parsed.Path === "string" ? parsed.Path : "";
			color = typeof parsed.Color === "string" ? parsed.Color : "";
		} catch {
			this.Status("Select a folder first.");
			return;
		}
		if (!path.endsWith("/")) {
			this.Status(path ? "Color applies to a folder." : "Select a folder first.");
			return;
		}
		const before = this._folders.Snapshot();
		const saved = this._folders.Set(path, color);
		if ("Error" in saved) {
			this.Status(saved.Error);
			return;
		}
		const stored = await this.PersistFolders(before);
		if (!stored) return;
		this.ShowEntity();
		this.Status(path);
	}

	/** Clears a folder color, keeps its id, and writes the project metadata. */
	public async ResetFolderColor(path: string): Promise<void> {
		const before = this._folders.Snapshot();
		if (!path || !this._folders.Reset(path)) {
			this.Status("Select a folder first.");
			return;
		}
		const stored = await this.PersistFolders(before);
		if (!stored) return;
		this.ShowEntity();
		this.Status("Color reset");
	}

	/** Reads saved folder ids. A missing file leaves the index empty. */
	public async LoadFolders(): Promise<void> {
		const read = await LoadFolderStore();
		if ("Error" in read) {
			this.Status(read.Error);
			return;
		}
		this._folders.Load(read.Store);
		this.ShowEntity();
	}

	private async PersistFolders(before: FolderSnapshot): Promise<boolean> {
		const stored = await SaveFolderStore(this._folders.Snapshot());
		if ("Error" in stored) {
			this._folders.Load(before);
			this.ShowEntity();
			this.Status(stored.Error);
			return false;
		}
		return true;
	}

	/** Opens the current UI document in another window. The same file is selected there. */
	public OpenDesignerWindow(): void {
		if (!this._designPath) {
			this.Status("Open a UI document first.");
			return;
		}
		const url = new URL(location.href);
		url.searchParams.set("design", this._designPath);
		const opened = window.open(url.toString(), "cse-designer");
		this.Status(opened ? "Designer window opened" : "The designer window was blocked.");
	}

	/** A new window starts on the document named in `?design=`. */
	public ApplyDesignQuery(search = location.search): Promise<void> | undefined {
		const design = new URLSearchParams(search).get("design");
		if (!design) return;
		return this.OpenPath(design);
	}

	/** Replaces the fixture graph with named entities from a project scene. */
	public UseScene(names: readonly string[]): void {
		if (names.length === 0) return;
		const text = names.map((name) => `Ent(${JSON.stringify(name)}, [])`).join("\n");
		this._session = new EditorSession(text);
		this.ShowEntity();
		this.Status(this._session.Selected);
		this.SyncHistory();
	}

	/** Replaces the graph with entities and the components written on them. */
	public UseOutline(entities: readonly { Name: string; Position?: readonly [number, number, number]; Rotation?: readonly [number, number, number, number]; Size?: readonly [number, number, number]; Color?: readonly [number, number, number]; LocalId?: string; Pending?: readonly { Key: string; Text: string; }[]; Components: readonly { Kind: "comp" | "csharp"; Type: string; Props?: Record<string, unknown>; }[]; }[]): void {
		const text = entities.map((entity) => {
			const components = entity.Components.map((component) => {
				const call = component.Kind === "csharp" ? "CSharp" : "Comp";
				return `${call}(${JSON.stringify(component.Type)}, ${JSON.stringify(component.Props ?? {})})`;
			}).join(", ");
			const fields: string[] = [];
			if (entity.Position) fields.push(`position: [${entity.Position.join(", ")}]`);
			if (entity.Rotation) fields.push(`rotation: [${entity.Rotation.join(", ")}]`);
			if (entity.Size) fields.push(`size: [${entity.Size.join(", ")}]`);
			if (entity.Color) fields.push(`color: [${entity.Color.join(", ")}]`);
			if (entity.LocalId) fields.push(`localEntityId: ${JSON.stringify(entity.LocalId)}`);
			for (const option of entity.Pending ?? []) fields.push(`${option.Key}: ${option.Text}`);
			const place = fields.length === 0 ? "" : `, { ${fields.join(", ")} }`;
			return `Ent(${JSON.stringify(entity.Name)}, [${components}]${place})`;
		}).join("\n");
		this._session = new EditorSession(text, "", "");
		this._session.SetTypes(this._types);
		this.ShowEntity();
		this.Status(this._session.Selected || "Scene is empty.");
		this.SyncHistory();
	}

	/** Opens an exact source document. An unsuccessful open leaves the active scene intact. */
	public async OpenScene(path = ""): Promise<void> {
		if (this._sceneFile?.Changed(this._session.Scene.Entities) && !window.confirm("This scene has unsaved changes. Discard them and open another scene?")) return;
		const request = ++this._openSceneRequest;
		this.Status("Opening scene...");
		const result = await OpenSceneDocument(path);
		if (request !== this._openSceneRequest) return;
		if ("Error" in result) { this.Status(result.Error); return; }
		this.LoadSceneFile(result);
	}

	public LoadSceneFile(file: SceneFile): void {
		this._openSceneRequest++;
		this._sceneFile = new SceneDocument(file);
		this._session = new EditorSession({ Entities: structuredClone(file.Entities) }, "", "");
		this._session.SetTypes(this._types);
		this.ShowEntity();
		this.SyncHistory();
		this.Widget<WindowController>("WorkWindow").Title = "Preview";
		this.ShowWorkspace("edit");
		this.Status(`Opened ${file.Path}`);
	}

	public async SaveScene(): Promise<void> {
		if (!this._sceneFile) { this.Status("Open a scene before saving."); return; }
		const file = this._sceneFile;
		this.Status("Saving scene...");
		const message = await file.Save(this._session.Scene.Entities);
		if (this._sceneFile === file) this.Status(message);
	}

	/** Startup has no sample project fallback when the host is unavailable. */
	public ClearProject(): void {
		this._playRequest++;
		this._previewPaused = null;
		this.ClearPauseRequest();
		this.ClearLiveScene();
		this._play = "stopped";
		this.Widget<ProjectProp>("GameHost").SetProp("url", "");
		this._projectFile = null;
		this._projectVersion++;
		this._openSceneRequest++;
		this._sceneFile = null;
		this._types = [];
		this._content = [];
		this._source = [];
		this.SyncPlay();
		this.UseOutline([]);
		this.Widget<WindowController>("WorkWindow").Title = "Preview";
		this.ShowWorkspace("edit");
		this.Status("Open a project to begin.");
	}

	/** Adds a catalog component to the selected entity. */
	public AddToSelection(name: string): void {
		this.Status(this._session.Add(name));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Removes one component from the selected entity. */
	public RemoveFromSelection(type: string): void {
		this.Status(this._session.Remove(type));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Adds one copied item to an editable list. */
	public AppendList(declared: string): void {
		this.Status(this._session.Append(declared));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Removes one item from an editable list. */
	public DropListItem(declared: string): void {
		this.Status(this._session.DropItem(declared));
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Adds an empty entity and selects it. */
	public AddEntity(): void {
		this.Status(this._session.Create());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Copies the selected entity and selects the copy. */
	public DuplicateEntity(): void {
		this.Status(this._session.Duplicate());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Puts the selected entity on the editor clipboard. */
	public CopyEntity(): void {
		this.Status(this._session.Copy());
		this.SyncHistory();
	}

	/** Copies the selected entity and removes it from the list. */
	public CutEntity(): void {
		this.Status(this._session.Cut());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Inserts the clipboard entity after the selection. */
	public PasteEntity(): void {
		this.Status(this._session.Paste());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** Deletes the selected entity from the scene fixture. */
	public DeleteEntity(): void {
		this.Status(this._session.Delete());
		this.ShowEntity();
		this.SyncHistory();
	}

	/** A script dropped on the graph or scene map adds its class when that class is a component. */
	public DropScript(path: string): void {
		const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
		const file = path.slice(cut + 1);
		const stem = file.replace(/\.(ts|cs)$/i, "");
		if (stem === file) {
			this.Status("That file is not a component script.");
			return;
		}
		this.AddToSelection(stem);
	}

	/** Attaches class source so the inspector can show that component's fields. */
	public UseTypes(entries: readonly TypeBody[]): void {
		if (entries.length === 0) return;
		this._types = [...entries];
		this._session.SetTypes(entries);
		this.ShowEntity();
	}

	private ShowEntity(): void {
		this.List().SetProp("names", JSON.stringify(this._session.Names()));
		this.List().SetProp("hierarchy", JSON.stringify(this._session.Hierarchy()));
		this.List().SetProp("selected", this._session.Selected);
		this.Widget<ProjectProp>("SceneMap").SetProp("marks", JSON.stringify(this._session.Marks()));
		this.Widget<ProjectProp>("SceneMap").SetProp("selected", this._session.Selected);
		this.Widget<ProjectProp>("ViewportHost").SetProp("marks", JSON.stringify(this._session.Marks()));
		this.Widget<ProjectProp>("ViewportHost").SetProp("selected", this._session.Selected);
		const inspector = this.Widget<ProjectProp>("InspectorPane");
		inspector.SetProp("rows", JSON.stringify(this._session.Rows()));
		inspector.SetProp("catalog", JSON.stringify(this._session.Catalog.map((kind) => {
			const source = this._types.find((entry) => entry.Name === kind.Name && entry.Language === kind.Language);
			return { Name: kind.Name, Category: source?.Category ?? "Components", Path: source?.Path };
		})));
		const browser = this.Widget<ProjectProp>("BrowserList");
		browser.SetProp("content", JSON.stringify(this._content));
		browser.SetProp("source", JSON.stringify(this._source));
		browser.SetProp("colors", JSON.stringify(this._folders.Rows()));
	}

	/** Replaces the fixture file lists with a project on disk. An empty name is ignored. */
	public ShowProject(name: string, content: readonly string[], source: readonly string[], projectFile?: string): void {
		if (!name) return;
		this.Stop();
		this._projectVersion++;
		this._projectFile = typeof projectFile === "string" && projectFile.length > 0 ? projectFile : null;
		this.SyncPlay();
		this._content = [...content];
		this._source = [...source];
		this.ShowEntity();
		this.Status(name);
	}

	/** Requests the game server for the current project from the desktop host. */
	public async PrepareGamePreview(): Promise<string> {
		const file = this._projectFile;
		const version = this._projectVersion;
		if (!file) throw new Error("Open a project before starting the game.");
		const host = (window as Window & { cse?: { projects?: { PrepareGamePreview?: (file: string) => Promise<string>; }; }; }).cse;
		if (!host?.projects?.PrepareGamePreview) throw new Error("Game preview is not available in this host.");
		const url = await host.projects.PrepareGamePreview(file);
		if (this._projectVersion !== version) throw new Error("The project changed while the game was starting.");
		return url;
	}

	private List(): ProjectProp { return this.Widget<ProjectProp>("GraphList"); }

	/** The console tab lives under the scene, between Graph and Inspector. */
	public ToggleConsole(): void {
		this._console = !this._console;
		this.SetConsoleVisible(this._console);
		this.Widget<SplitController>("CenterSplit").SetWeights(this._console ? [0.52, 0.24, 0.24] : [0.58, 0.42, 0.05]);
		this.Status(this._console ? "Console shown" : "Console hidden");
	}

	private SetConsoleVisible(visible: boolean): void {
		this.Widget<TextBoxController>("PageConsole").SetVisible(visible);
		this.Widget<ButtonController>("ClearConsole").SetVisible(visible);
	}

	/** Stores the current dock under the next Layout name and checks it in View. */
	public SaveLayout(): void {
		const layouts = this.Layouts();
		const preset = this.Capture(`Layout ${layouts.length + 1}`);
		layouts.push(preset);
		this.Settings.Set("Editor.Layouts", layouts as unknown as JsonValue);
		this._layout = preset.Name;
		this.Settings.Set("Editor.Layout", preset.Name);
		this.BuildMenu(this.ThemeIndex());
		this.Status(`${preset.Name} saved`);
	}

	/** Restores Default or a saved layout. An unknown name leaves the dock alone. */
	public ApplyLayout(name: string): void {
		const preset = name === "Default" ? this._default : this.Layouts().find((entry) => entry.Name === name);
		if (!preset) return;
		for (const split of Splits) {
			const weights = preset.Splits[split];
			if (weights && weights.length === this._default.Splits[split]?.length) this.Widget<SplitController>(split).SetWeights(weights);
		}
		for (const panel of Panels) this.Widget<WindowController>(panel).SetVisible(!preset.Hidden.includes(panel));
		this._console = preset.Console;
		this.SetConsoleVisible(preset.Console);
		this._layout = preset.Name;
		this.Settings.Set("Editor.Layout", preset.Name);
		this.BuildMenu(this.ThemeIndex());
		for (const panel of Panels) this.Menu.Find(`panel-${panel}`)!.Checked = this.Widget<WindowController>(panel).Visible;
		this.Status(`${preset.Name} applied`);
	}

	private Capture(name: string): LayoutPreset {
		const splits: Record<string, number[]> = {};
		for (const split of Splits) splits[split] = [...this.Widget<SplitController>(split).Weights];
		return {
			Name: name,
			Splits: splits,
			Hidden: Panels.filter((panel) => !this.Widget<WindowController>(panel).Visible),
			Console: this._console,
		};
	}

	private Layouts(): LayoutPreset[] {
		const stored = this.Settings.Get("Editor.Layouts", [] as JsonValue[]);
		if (!Array.isArray(stored)) return [];
		const presets: LayoutPreset[] = [];
		for (const entry of stored) {
			if (!this.IsPreset(entry)) continue;
			presets.push(entry as unknown as LayoutPreset);
		}
		return presets;
	}

	private IsPreset(value: JsonValue): boolean {
		if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
		const name = value["Name"];
		const splits = value["Splits"];
		const hidden = value["Hidden"];
		const console = value["Console"];
		return typeof name === "string" && typeof splits === "object" && splits !== null && !Array.isArray(splits)
			&& Array.isArray(hidden) && typeof console === "boolean";
	}

	private ThemeIndex(): number {
		return ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[BabylonDark]!.Label), BabylonDark);
	}

	private TogglePanel(name: string): void {
		const window = this.Widget<WindowController>(name);
		if (window.Visible) window.RequestClose();
		else window.SetVisible(true);
		this.SyncPanel(name);
	}

	private SyncPanel(name: string): void {
		const window = this.Widget<WindowController>(name);
		const item = this.Menu.Find(`panel-${name}`)!;
		item.Checked = window.Visible;
		this.Status(window.Visible ? `${window.Title} shown` : `${window.Title} hidden`);
	}

	private Code(): CodeSurface { return this.Widget<CodeSurface>("CodeSurface"); }

	private Status(text: string): void {
		this.Widget<StatusBarController>("Status").SetText(0, text);
		if (!text) return;
		this._consoleLines.push(text);
		if (this._consoleLines.length > 250) this._consoleLines.shift();
		this.Widget<TextBoxController>("PageConsole").SetValue(this._consoleLines.join("\n"));
	}
}
