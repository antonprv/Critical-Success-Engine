// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSProgramForm, ProgramLook, SetProgramTheme, type FProgramTheme } from "@cse/program";
import {
	Actions, ToolThemeIndex, ToolThemes, GetQuasarServices,
	EMessageBoxButtons, EMessageBoxResult, ParseLayout, EWinKit, type CSUiDocument, type CSButtonController, type CSLabelController, type CSMenuController, type FMenuItem, type CSSplitController, type CSStatusBarController, type CSTextBoxController, type CSWindowController,
} from "@cse/ui";
import type { FJsonValue } from "@cse/core/Engine/Storage/SettingsStorage";
import type { FManagedMethodRequest } from "../../../../CSEngine/Core/Source/Workers/Protocol/EditorPreviewProtocol";
import { WorkspaceEnabled, Workspaces } from "./EditorWorkspaces";
export { Workspaces } from "./EditorWorkspaces";
import { BuildCodeSurfaceProps } from "./EditorCodeSurfaceProps";
import { BuildSceneWidgetProps } from "./EditorSceneWidgetProps";
import { ReadEditorText } from "./EditorText";
import { BuildEditorMenu } from "./EditorMenu";
import type { FEditorProjectModules, FProjectModuleSummary } from "./ProjectModuleSummary";
import { SceneTools, Transport, WorkTabs, WorkTabState } from "./EditorWorkTabs";
export { WorkTabs } from "./EditorWorkTabs";
import { CaptureDockLayout, PlanDockLayout } from "./EditorDockLayout";
import { ReadLayoutPresets, type FLayoutPreset } from "./EditorLayoutPresets";
export type { LayoutPreset } from "./EditorLayoutPresets";
import { OpenDetachedPlugin } from "./EditorDetachedPlugin";
import { ResolveToolRoute } from "./EditorToolRoute";
import { CSEditorPluginTab } from "./EditorPluginTab";
import { CSEditorPluginLifecycle } from "./EditorPluginLifecycle";
import { PluginCatalog } from "../../../Modules/Shell/Source/PluginCatalog";
import type { IEditorPluginHost, FPluginTab } from "../../../Modules/Shell/Source/EditorPlugin";
import { CSSceneEditorSession, SampleContent, SampleSource } from "../../../Modules/SceneEdit/Source/Session";
import { CreateEditorBrowserItem } from "./EditorBrowserCreation";
import { CSEditorFolderColors } from "./EditorFolderColors";
import { CSContentFolderIndex } from "../../../Modules/ContentBrowser/Source/Folders";
import { CSEditorModelImports } from "./EditorModelImports";
import { RenameEditorBrowserEntry } from "./EditorBrowserRename";
import type { FProjectTypeBody } from "../ProjectServe";
import type {
	FManagedComponentDeclaration,
	FScriptCatalogEntry,
} from "../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import { BuildDesignerPreview } from "./EditorDesignerPreview";
import type { FPreviewEdit } from "../../../Modules/SceneEdit/Source/PreviewGizmo";
import type { EEntityPreset } from "../../../Modules/SceneEdit/Source/EntityPresets";
import type { FEditorSceneCommand } from "../UIComponents/SceneContextMenu";
import { CSEditorSceneDocuments } from "./EditorSceneDocuments";
import { OpenSceneDocument, WriteMapPreview, type FSceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import { IsMapPath } from "../../../Modules/SceneEdit/Source/MapSceneSource";
import { CSEditorLivePoseScene } from "./EditorLivePoseScene";

import { DefaultKeymap, Pressed, ReadKeymap, type FKeyBinding } from "./EditorKeymap";
import { DescribeSavedPlayChange } from "./SavedMethodBody";
import { PlayDeferredNotice, PlayMethodNotice } from "./PlayMethodNotice";
import { CSPreferences } from "./Preferences";
import { CSEditorLivePoseRequests, type FPreviewPoseRequest } from "./EditorLivePoseRequests";
import { CSEditorLiveInspector, type FLiveInspectorRequest, type FLiveInspectorResult } from "./EditorLiveInspector";
import type { FInspectorRow } from "../../../Modules/SceneEdit/Source/InspectorRows";
import { CSContinuousProbeBake } from "./ContinuousProbeBake";
import { CSEditorPreviewRun } from "./EditorPreviewRun";
import { CSEditorPreviewPause, type FPreviewPauseRequest } from "./EditorPreviewPause";
import { CSEditorProjectPreview } from "./EditorProjectPreview";
import { CSEditorCompileStatus, type IEditorCompileStatusHost } from "./EditorCompileStatus";
import { ConsoleGroupLine, ConsoleLineAt, ConsoleEntryAt, ConsoleEntrySource, FilterConsoleLines, RememberConsoleLine, ResolveConsoleSource, type FEditorConsoleEntry } from "./EditorConsoleFilter";
import { CSEditorProjectLog, type FEditorProjectLogRecord, type IEditorProjectLogHost } from "./EditorProjectLog";
import { CSEditorModuleReadiness, type IEditorModuleReadinessHost } from "./EditorModuleReadiness";
import { CSEditorScriptCatalog, type IEditorScriptCatalogHost } from "./EditorScriptCatalog";
import { EditorTypeLibraryUrl, ProjectScriptTypeBodies } from "./EditorProjectScriptTypes";
import { CSProjectPluginState, type FPluginPreference } from "./ProjectPlugins";
import { GuardToolWindowClose } from "./EditorToolWindowClose";
import { FocusModal } from "./ModalFocus";
import { BuildToolWindowLayout } from "./EditorToolWindowLayout";

/** The shell that is on screen, so the page can hand it a project after startup. */
export let ActiveEditor: CSEditorForm | null = null;

function RememberEditor(form: CSEditorForm): void {
	ActiveEditor = form;
}

/** Every tool theme, in the shared order. */
export const Themes: { Label: string; Theme: FProgramTheme; }[] = ToolThemes.map((theme) => ({
	Label: theme.Label,
	Theme: { Kit: theme.Kit, Theme: theme.Theme, Tailwind: theme.Tailwind },
}));

export const CraftDark = Themes.findIndex((theme) => theme.Label === "Craft (dark)");
const BabylonDark = Themes.findIndex((theme) => theme.Label === "Babylon (dark)");

/** Scene and Game stay in the Editor workspace. */

/** Tabs along the bottom of the content browser. */
export const BrowserTabs = [
	{ Id: "content", Label: "Content", Button: "BtnContent", Page: "PageContent" },
	{ Id: "source", Label: "Source", Button: "BtnSource", Page: "PageSource" },
] as const;

const Panels = ["GraphWindow", "ContentWindow", "WorkWindow", "InspectorWindow"] as const;
const Splits = ["EditDock", "CenterSplit", "PreviewSplit", "SpaceSplit"] as const;

interface IEditorCodeSurface {
	SetProp(key: string, value: string | boolean): void;
	Properties: Record<string, unknown>;
}

interface FPreviewMethodRequest {
	id: number;
	componentName: string;
	methodName: string;
	body: string;
}

interface IEditorWidgetProps {
	SetProp(key: string, value: string | number | boolean | FPreviewPauseRequest | FPreviewPoseRequest | FLiveInspectorRequest | FPreviewMethodRequest | FManagedMethodRequest | null): void;
	readonly Properties: Record<string, unknown>;
}


/**
 * The editor shell. Workspace buttons sit in the center of the menu.
 * The console dock is the bottom of the center column. Layouts can be saved.
 */
export class CSEditorForm extends CSProgramForm {
	private _space = "edit";
	private _toolDocument: CSUiDocument | null = null;
	private _toolPluginId = "";
	private _codePath = "";
	private _codeOpenRequest = 0;
	private _designOpenRequest = 0;
	private readonly _previewRun = new CSEditorPreviewRun();
	private _methodRequestId = 0;
	private _playMethodRevision = 0;
	private _playMethodLabel = "";
	private _previewDrain: { id: number; finish(ok: boolean): void } | undefined;
	private _windowDrain: Promise<boolean> | undefined;
	private _previewPreparationAbort: AbortController | undefined;
	private _projectKind: "Game" | "Program" = "Game";
	private readonly _previewPause = new CSEditorPreviewPause();
	private readonly _poseRequests = new CSEditorLivePoseRequests(() => this._previewRun.State === "open");
	private readonly _liveScene = new CSEditorLivePoseScene();
	private readonly _liveInspector = new CSEditorLiveInspector(
		(request) => this.Widget<IEditorWidgetProps>("GameHost").SetProp("inspectorRequest", request),
		(fields) => this.Widget<IEditorWidgetProps>("InspectorPane").SetProp("liveFields",
			JSON.stringify(fields.map(({ request, value }) => [request.rowKey, value]))),
	);
	private _liveOverlay = false;
	private readonly _projectPreview = new CSEditorProjectPreview();
	private readonly _compileStatus = new CSEditorCompileStatus(
		(options) => GetQuasarServices().Notify(options),
		(message, detail) => { this.StatusInternal(message); if (detail) this.AppendConsoleInternal(detail); },
	);
	private readonly _projectLog = new CSEditorProjectLog(
		(line, record) => this.AppendConsoleInternal(line, record),
	);
	private readonly _moduleReadiness = new CSEditorModuleReadiness(
		(options) => GetQuasarServices().Notify(options),
		(message, detail) => {
			this.StatusInternal(message);
			if (detail) this.AppendConsoleInternal(detail);
			this.SyncPlayInternal();
		},
	);
	private readonly _scriptCatalog = new CSEditorScriptCatalog(
		(entries, managed) => this.UseProjectScriptCatalog(entries, managed ?? []),
		(message, detail) => { this.StatusInternal(message); this.AppendConsoleInternal(detail); },
		() => this._previewRun.State === "stopped",
		GetQuasarServices().Notify.bind(GetQuasarServices()),
	);
	private _console = false;
	private _consoleWeight = 0.24;
	private readonly _consoleLines: FEditorConsoleEntry[] = [];
	private _projectFile = "";
	private readonly _openConsoleSource = (event: Event): void => {
		const target = event.target;
		if (!(target instanceof HTMLTextAreaElement)) return;
		if (!target.closest("[data-name=\"PageConsole\"]")) return;
		const offset = target.selectionStart ?? 0;
		const row = ConsoleLineAt(this.Widget<CSTextBoxController>("PageConsole").Value, offset);
		const entry = ConsoleEntryAt(this._consoleLines, this.ConsoleFilterInternal(), offset);
		const source = ConsoleEntrySource(entry, row, this._projectFile);
		if (!source) {
			this.Widget<CSStatusBarController>("Status").SetText(0, "No source location");
			return;
		}
		void this.OpenCode(ResolveConsoleSource(source.path, this._projectFile), source.line);
	};
	private _consoleSearch = "";
	private _consoleSeverity = "";
	private _consoleCategory = "";
	private _consoleScrollFrame: number | undefined;
	private _layout = "Default";
	private _session = new CSSceneEditorSession();
	private _content = SampleContent;
	private _mapInspectionRequest = 0;
	private _pendingMapCapture: { request: number; path: string } | undefined;
	private _savingMapPreview = false;
	private readonly _mapPreviews = new Map<string, string>();
	private _source = SampleSource;
	private _browser: "content" | "source" = "content";
	private readonly _folders = new CSContentFolderIndex();
	private readonly _modelImports = new CSEditorModelImports(
		() => this._content, (text) => this.StatusInternal(text), () => this.ShowEntityInternal(),
	);
	private readonly _folderColors = new CSEditorFolderColors(
		this._folders, (text) => this.StatusInternal(text), () => this.ShowEntityInternal(),
	);
	private _designPath = "";
	private _saveRequest = 0;
	private _renameRequest = 0;
	private _browserMutationRevision = 0;
	private _cameraRequest = 0;
	private _snap = false;
	private readonly _sceneDocuments = new CSEditorSceneDocuments();
	private _types: FProjectTypeBody[] = [];
	private _baseTypes: FProjectTypeBody[] = [];
	private _projectScriptTypes: FProjectTypeBody[] = [];
	private _projectScriptEntries: readonly FScriptCatalogEntry[] = [];
	private _managedProjectComponents: readonly FManagedComponentDeclaration[] = [];
	private _engineModules: readonly string[] = [];
	private readonly _keys = new AbortController();
	private readonly _pluginTabs = new CSEditorPluginTab();
	private get _pluginTab(): FPluginTab | null { return this._pluginTabs.Current; }
	private readonly _projectPlugins = new CSProjectPluginState(PluginCatalog);
	private readonly _pluginLifecycle = new CSEditorPluginLifecycle(PluginCatalog, (id) => this.PluginHost(id));
	private _default: FLayoutPreset = { Name: "Default", Splits: {}, Hidden: [], Console: false };
	private _keymap: Record<string, FKeyBinding> = DefaultKeymap();
	private _contentDrawer = false;
	private _drawerOverTool = false;
	private _browserFolded = false;
	private _contentTitlebarFrame: number | undefined;
	private _contentTitlebarDisposed = false;
	private get Menu(): CSMenuController { return this.Widget<CSMenuController>("Menu"); }

	public override OnConstruct(): void {
		const theme = ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[BabylonDark]!.Label), BabylonDark);
		SetProgramTheme(Themes[theme]!.Theme);
		this._keymap = ReadKeymap(this.Settings.Get("Editor.Keymap", ""));
		this.ApplyFontSizeInternal();
		this.ApplyUiScaleInternal();
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("keymap", JSON.stringify(this._keymap));
		this._default = this.CaptureInternal("Default");
		this.Widget<IEditorWidgetProps>("DesignerHost").SetProp("themeIndex", String(theme));
		this.SetConsoleVisibleInternal(false);
		document.addEventListener("dblclick", this._openConsoleSource);
		this.On("DesignerHost", "theme", (value) => this.ChooseThemeInternal(Number(value)));
		this.On("DesignerHost", "command", (id) => { const item = this.Menu.Find(String(id)); if (item) this.OnMenuInternal(item); });
		this.On("ClearConsole", "click", () => {
			this._consoleLines.length = 0;
			this.RenderConsoleInternal();
		});
		this.On("CopyConsole", "click", () => {
			const text = this.Widget<CSTextBoxController>("PageConsole").Value;
			Actions.CopyToClipboard(text);
			this.Widget<CSStatusBarController>("Status").SetText(0, "Console copied");
		});
		this.On("ConsoleSearch", "change", (value) => {
			this._consoleSearch = String(value);
			this.RenderConsoleInternal();
		});
		this.On("ConsoleSeverity", "change", (value) => {
			this._consoleSeverity = String(value);
			this.RenderConsoleInternal();
		});
		this.On("ConsoleCategory", "change", (value) => {
			this._consoleCategory = String(value);
			this.RenderConsoleInternal();
		});
		this.On("Menu", "invoke", (item) => this.OnMenuInternal(item as FMenuItem));
		for (const name of Panels) this.On(name, "close", () => this.SyncPanelInternal(name));
		for (const tab of WorkTabs) this.On(tab.Button, "click", () => this.ShowTab(tab.Id));
		for (const tab of BrowserTabs) this.On(tab.Button, "click", () => this.ShowBrowser(tab.Id));
		for (const space of Workspaces) this.On(space.Button, "click", () => this.ShowWorkspace(space.Id));
		this.On("BtnPlugin", "click", () => { if (this._pluginTab) this.ShowWorkspace(this._pluginTab.Id); });
		this.On("BtnConsole", "click", () => this.ToggleConsole());
		this.On("BtnContentBrowser", "click", () => this.SetContentFoldedInternal(false));
		this.Widget<CSButtonController>("BtnContentBrowser").SetVisible(false);
		this.On("CodeHost", "saved", (path, text, expected) => {
			if (typeof path !== "string") return;
			if (this.IsProbeBakeDocumentInternal(path)) this._continuousBake.Invalidate(path);
			if (this._moduleRuleFiles.includes(path)) void this.RefreshProjectModulesInternal();
			if (typeof text !== "string" || typeof expected !== "string") return;
			const source = path.replaceAll("\\", "/");
			if (/^Source\/.+\.cs$/iu.test(source)) {
				if (this._previewRun.State !== "open" || text === expected) return;
				const host = this.Widget<IEditorWidgetProps>("GameHost");
				if (host.Properties["methodRequest"]) {
					const notice = PlayDeferredNotice(this._playMethodRevision);
					this.StatusInternal(notice.message);
					void GetQuasarServices().Notify(notice);
					return;
				}
				this._playMethodLabel = source.slice(source.lastIndexOf("/") + 1);
				host.SetProp("methodRequest", {
					id: ++this._methodRequestId, source, text,
				});
				return;
			}
			if (!/\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/iu.test(path)) return;
			this.OfferSavedMethodBodyInternal(expected, text);
		});
		void this.LoadLightingPreferenceInternal();
		this.On("CodeHost", "message", (message) => this.StatusInternal(String(message)));
		this.On("BtnPlay", "click", () => void this.Play());
		this.On("BtnPause", "click", () => this.Pause());
		this.On("GameHost", "previewReady", () => {
			if (this._previewRun.State !== "open") return;
			this._previewPause.Reset(false);
			this.ClearPausePropInternal();
			this.SyncPlayInternal();
			this._liveScene.Remember(this._sceneDocuments.Current?.Text);
			this.RequestLivePosesInternal(true);
			this.UpdateLiveInspectorInternal(this._session.Rows());
			this._liveInspector.Start();
		});
		this.On("GameHost", "previewResult", (result) => this.FinishPauseInternal(result as { id: number; ok: boolean }));
		this.On("GameHost", "previewMethodBody", (result) => {
			this.FinishPreviewMethodBodyInternal(result as { id: number; result: string });
		});
		this.On("GameHost", "previewDrain", (result) => {
			const reply = result as { id: number; ok: boolean };
			const pending = this._previewDrain;
			if (pending !== undefined && pending.id === reply.id) pending.finish(reply.ok);
		});
		this.ListenForWindowCloseDrainInternal();
		this.On("GameHost", "previewPoses", (result) => this.FinishLivePosesInternal(result as { id: number; snapshot: unknown }));
		this.On("GameHost", "previewInspector", (result) => this._liveInspector.Receive(result as FLiveInspectorResult));
		this.On("BtnStop", "click", () => this.Stop());
		this.On("BtnMove", "click", () => this.SetTool("move"));
		this.On("BtnSelect", "click", () => this.SetTool("select"));
		this.On("BtnFreeflow", "click", () => this.SetTool("freeflow"));
		this.On("BtnBackground", "click", () => {
			const button = this.Widget<CSButtonController>("BtnBackground");
			button.IsDefault = !button.IsDefault;
			this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("editorBackground", button.IsDefault);
		});
		this.On("BtnRotate", "click", () => this.SetTool("rotate"));
		this.On("BtnScale", "click", () => this.SetTool("scale"));
		this.On("BtnWorld", "click", () => this.SetSpace("world"));
		this.On("BtnLocal", "click", () => this.SetSpace("local"));
		const toggleSnap = (): void => {
			this._snap = !this._snap;
			this.Widget<CSButtonController>("BtnSnap").IsDefault = this._snap;
			this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("snap", this._snap);
		};
		this.On("BtnSnap", "click", toggleSnap);
		this.On("ViewportHost", "toggleSnap", toggleSnap);
		this.On("ViewportHost", "tool", (tool) => this.SetTool(String(tool)));
		this.On("BtnFocus", "click", () => this.FramePreviewInternal("selection"));
		this.On("BtnFrameAll", "click", () => this.FramePreviewInternal("scene"));
		this.On("GraphList", "select", (name) => this.SelectEntity(String(name)));
		this.On("SceneMap", "select", (name) => this.SelectEntity(String(name)));
		this.On("SceneMap", "move", (payload) => {
			if (this._liveOverlay) return;
			this.MoveEntity(String(payload));
		});
		this.On("ViewportHost", "interaction", (busy) => {
			this._viewportBusy = busy === true;
			this.SyncContinuousBakeInternal();
		});
		this.On("ViewportHost", "select", (name) => this.SelectEntity(String(name)));
		this.On("ViewportHost", "transform", (payload) => {
			if (this._liveOverlay) return;
			this.EditPreview(JSON.parse(String(payload)) as FPreviewEdit);
		});
		this.On("ViewportHost", "undo", () => this.Undo());
		this.On("ViewportHost", "redo", () => this.Redo());
		for (const widget of ["GraphList", "ViewportHost"]) {
			this.On(widget, "sceneCommand", (command) => this.RunSceneCommandInternal(command as FEditorSceneCommand));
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
			this.StatusInternal(this._session.ApplyInspectorTransform(JSON.parse(String(payload)) as Record<string, string>));
			this.ShowEntityInternal();
			this.SyncHistoryInternal();
		});
		this.On("InspectorPane", "transformPresence", (present) => {
			const attach = present === true;
			this.ComponentChangeInternal(this._session.SetTransformPresence(attach), attach ? "Transform added" : "Transform removed");
		});
		this.On("InspectorPane", "reset", () => {
			this.StatusInternal(this._session.ResetTransform());
			this.ShowEntityInternal();
			this.SyncHistoryInternal();
		});
		this.On("InspectorPane", "add", (name) => this.AddToSelection(String(name)));
		this.On("InspectorPane", "remove", (type) => this.RemoveFromSelection(String(type)));
		this.On("InspectorPane", "undo", () => this.Undo());
		this.On("InspectorPane", "redo", () => this.Redo());
		this.On("InspectorPane", "append", (declared) => this.AppendList(String(declared)));
		this.On("InspectorPane", "moveListUp", (declared) => this.MoveListItem(String(declared), -1));
		this.On("InspectorPane", "moveListDown", (declared) => this.MoveListItem(String(declared), 1));
		this.On("InspectorPane", "addDictionaryEntry", (payload) => this.ChangeDictionaryEntryInternal(String(payload), true));
		this.On("InspectorPane", "removeDictionaryEntry", (payload) => this.ChangeDictionaryEntryInternal(String(payload), false));
		this.On("InspectorPane", "drop", (declared) => this.DropListItem(String(declared)));
		this.On("GraphList", "drop", (path) => this.DropScript(String(path)));
		this.On("GraphList", "reparent", (payload) => {
			const { Name, Parent } = JSON.parse(String(payload)) as { Name: string; Parent: string; };
			this.ReparentEntityInternal(Name, Parent);
		});
		this.On("SceneMap", "drop", (path) => this.DropScript(String(path)));
		this.On("BrowserList", "open", (path) => this.OpenPath(String(path)));
		this.On("BrowserList", "inspectMap", (path) => { void this.InspectMapInternal(String(path)); });
		for (const widget of ["BrowserList", "InspectorPane"]) {
			this.On(widget, "updateMapPreview", (path) => this.UpdateMapPreviewInternal(String(path)));
		}
		this.On("InspectorPane", "captureFirstMapPreview", (path) => this.CaptureFirstMapPreviewInternal(String(path)));
		this.On("ViewportHost", "mapCapture", (payload) => {
			const { request, image } = payload as { request: number; image: string };
			void this.SaveMapCaptureInternal(request, image);
		});
		this.On("BrowserList", "rename", (payload) => this.RenameBrowserEntry(String(payload)));
		this.On("BrowserList", "create", (payload) => this.CreateBrowserItem(String(payload)));
		this.On("BrowserList", "import", (payload) => void this.ImportBrowserItem(payload));
		this.On("BrowserList", "importFolder", (payload) => void this.ImportModelFolder(payload));
		this.On("BrowserList", "place", (path) => this.PlaceModel(String(path)));
		this.On("BrowserList", "color", (payload) => this.ColorFolder(String(payload)));
		this.On("BrowserList", "reset", (path) => this.ResetFolderColor(String(path)));
		this.ShowBrowser("content");
		this.LoadPlugins();
		this.BuildMenuInternal(theme);
		this.ApplyWorkspacesInternal();
		this.ShowTab("scene");
		const saved = this.Settings.Get("Editor.Layout", "Default");
		if (typeof saved === "string" && saved !== "Default") this.ApplyLayout(saved);
		this.SyncPlayInternal();
		this.ShowEntityInternal();
		RememberEditor(this);
		this.Widget<CSWindowController>("ContentWindow").Events.On("visible-change", (visible) => {
			if (visible) { this.QueueContentTitlebarInternal(); return; }
			if (this._contentDrawer) this.CloseContentDrawerInternal(false);
			else if (!this._browserFolded) this.Widget<CSButtonController>("BtnContentBrowser").SetVisible(false);
		});
		this.QueueContentTitlebarInternal();
		window.addEventListener("keydown", (event) => this.OnEditorKeyInternal(event), { capture: true, signal: this._keys.signal });
	}

	/** Editor shortcuts follow the keymap and the physical key, not the system language. */
	private OnEditorKeyInternal(event: KeyboardEvent): void {
		if (ActiveEditor !== this || this.Document.Dialogs?.Open.length || event.defaultPrevented) return;
		const target = event.target;
		if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
		const run = (id: string, action: () => void): boolean => {
			if (!Pressed(this._keymap, id, event)) return false;
			event.preventDefault();
			event.stopPropagation();
			action();
			return true;
		};
		if (run("content-browser", () => this.SummonContentBrowserInternal())) return;
		if (run("save", () => { if (this._space === "edit") void this.SaveScene(); else this.Widget<IEditorWidgetProps>("CodeHost").SetProp("saveRequest", String(++this._saveRequest)); })) return;
		if (run("undo", () => this.Undo())) return;
		if (run("redo", () => this.Redo())) return;
		if (run("duplicate", () => this.DuplicateEntity())) return;
		if (run("copy", () => this.CopyEntity())) return;
		if (run("cut", () => this.CutEntity())) return;
		if (run("paste", () => this.PasteEntity())) return;
		if (run("delete", () => this.DeleteEntity())) return;
	}

	/** Opens the content browser over the dock when it is closed, and puts it away again. A docked browser stays where it is. */
	private SummonContentBrowserInternal(): void {
		const panel = this.Widget<CSWindowController>("ContentWindow");
		const edit = this.Widget<CSWindowController>("EditSpace");
		const docked = panel.Visible && !panel.Closed && !this._contentDrawer && edit.Visible && this._space === "edit";
		if (this._browserFolded && this._space === "edit") { this.SetContentFoldedInternal(false); return; }
		if (docked) return;
		if (this._contentDrawer) { this.CloseContentDrawerInternal(true); return; }
		this._contentDrawer = true;
		const root = document.querySelector(".win-root");
		root?.classList.add("editor-browser-drawer");
		const overTool = this._space !== "edit";
		this._drawerOverTool = overTool;
		root?.classList.toggle("editor-browser-over-tool", overTool);
		edit.SetVisible(true);
		panel.Reopen();
		this.SetContentFoldedInternal(false);
	}

	/** Puts the floating browser back into the dock, in the place it left. */
	private PinContentBrowserInternal(): void {
		this._drawerOverTool = false;
		this._contentDrawer = false;
		document.querySelector(".win-root")?.classList.remove("editor-browser-drawer", "editor-browser-over-tool");
		this.ContentPinInternal()?.remove();
		const edit = this.Widget<CSWindowController>("EditSpace");
		edit.SetVisible(true);
		const panel = this.Widget<CSWindowController>("ContentWindow");
		panel.Reopen();
		this.SetContentFoldedInternal(false);
		this.ShowWorkspace("edit");
	}

	private CloseContentDrawerInternal(hidePanel: boolean): void {
		const overTool = this._drawerOverTool;
		this._contentDrawer = false;
		this._drawerOverTool = false;
		document.querySelector(".win-root")?.classList.remove("editor-browser-drawer", "editor-browser-over-tool");
		this.ContentPinInternal()?.remove();
		if (hidePanel) {
			this.Widget<CSWindowController>("ContentWindow").SetVisible(false);
		}
		if (overTool && this._space !== "edit") this.Widget<CSWindowController>("EditSpace").SetVisible(false);
		else if (!hidePanel) this.QueueContentTitlebarInternal();
	}

	/** Folds the docked browser away and leaves a button to the right of Console. */
	private SetContentFoldedInternal(folded: boolean): void {
		this._browserFolded = folded;
		const panel = this.Widget<CSWindowController>("ContentWindow");
		this.Widget<CSButtonController>("BtnContentBrowser").SetVisible(folded);
		if (folded) {
			document.querySelector(".editor-browser-fold")?.remove();
			panel.SetVisible(false);
			return;
		}
		panel.Reopen();
		this.QueueContentTitlebarInternal();
	}

	private ContentPinInternal(): HTMLButtonElement | null {
		return document.querySelector<HTMLButtonElement>(".editor-browser-pin");
	}

	private QueueContentTitlebarInternal(attempt = 0): void {
		if (this._contentTitlebarDisposed || this._contentTitlebarFrame !== undefined) return;
		this._contentTitlebarFrame = requestAnimationFrame(() => {
			this._contentTitlebarFrame = undefined;
			if (ActiveEditor !== this) return;
			if (this._contentDrawer) this.MountContentPinInternal(attempt);
			else this.MountContentFoldInternal(attempt);
		});
	}

	private MountContentFoldInternal(attempt = 0): void {
		if (this._browserFolded) return;
		const bar = document.querySelector('[data-name="ContentWindow"] .win-window__titlebar');
		if (!bar) { if (attempt < 4) this.QueueContentTitlebarInternal(attempt + 1); return; }
		if (bar.querySelector(".editor-browser-fold")) return;
		const fold = document.createElement("button");
		fold.type = "button";
		fold.className = "win-window__button editor-browser-fold";
		fold.setAttribute("aria-label", "Collapse");
		fold.title = "Collapse";
		fold.innerHTML = "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" aria-hidden=\"true\"><path fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M6 9l6 6 6-6\"/></svg>";
		fold.addEventListener("click", (event) => { event.stopPropagation(); this.SetContentFoldedInternal(true); });
		bar.insertBefore(fold, bar.querySelector(".win-window__button--close"));
	}

	private MountContentPinInternal(attempt = 0): void {
		const bar = document.querySelector('[data-name="ContentWindow"] .win-window__titlebar');
		if (!bar) { if (attempt < 4) this.QueueContentTitlebarInternal(attempt + 1); return; }
		bar.querySelector(".editor-browser-fold")?.remove();
		if (this.ContentPinInternal()) return;
		const pin = document.createElement("button");
		pin.type = "button";
		pin.className = "win-window__button editor-browser-pin";
		pin.setAttribute("aria-label", "Pin");
		pin.title = "Pin";
		pin.innerHTML = "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2z\"/></svg>";
		pin.addEventListener("click", (event) => { event.stopPropagation(); this.PinContentBrowserInternal(); });
		bar.insertBefore(pin, bar.querySelector(".win-window__button--close"));
	}

	public override OnDisposed(): void {
		document.removeEventListener("dblclick", this._openConsoleSource);
		this._previewDrain?.finish(false);
		this._projectPreview.StopLogging();
		this._previewPreparationAbort?.abort();
		this._previewPreparationAbort = undefined;
		this._moduleReadiness.SetProject();
		this._compileStatus.SetProject();
		this._projectLog.SetProject();
		this._scriptCatalog.SetProject();
		if (this._consoleScrollFrame !== undefined) cancelAnimationFrame(this._consoleScrollFrame);
		this._consoleScrollFrame = undefined;
		this._browserMutationRevision++;
		this._folderColors.ResetProject();
		this.InvalidateProjectModulesInternal();
		this._contentTitlebarDisposed = true;
		this._mapInspectionRequest++;
		if (this._contentTitlebarFrame !== undefined) cancelAnimationFrame(this._contentTitlebarFrame);
		this._contentTitlebarFrame = undefined;
		this._modelImports.Invalidate();
		this.InvalidateTextOpensInternal();
		this._previewRun.Stop();
		this._poseRequests.Reset();
		this._liveInspector.Stop();
		this._lightingPreferenceRevision++;
		this._bakeRevision = null;
		this._continuousBake.Reset();
		this._continuousBake.SetContinuous(false);
		this._probeBake?.abort();
		this._keys.abort();
		this._projectPlugins.ResetProject();
		this._pluginLifecycle.Dispose();
	}

	private BuildMenuInternal(theme: number): void {
		const items = BuildEditorMenu({
			LightingAvailable: this._lightingAvailable,
			ModulesAvailable: this._moduleSummary !== undefined,
			SaveDisabled: this._space !== "code" && !(this._space === "edit" && this._sceneDocuments.Current),
			BakeDisabled: !this.IsProbeBakeDocumentInternal(this._codePath) || !!this._probeBake || this._backgroundBake,
			ContinuousLighting: this._continuousLighting,
			BakeRunning: !!this._probeBake,
			DesignerDisabled: this._designPath === "",
			HasSelection: this._session.Selected !== "",
			CanUndo: this._session.CanUndo(),
			CanRedo: this._session.CanRedo(),
			CanPaste: this._session.CanPaste(),
			Layout: this._layout,
			Layouts: this.LayoutsInternal(),
			Panels: Panels.map((Id) => {
				const panel = this.Widget<CSWindowController>(Id);
				return { Id, Label: panel.Title, Visible: panel.Visible && !panel.Closed };
			}),
			Plugins: PluginCatalog.map((plugin) => ({ ...plugin, Enabled: this.PluginOn(plugin.Id) })),
			Themes,
			Theme: theme,
		}, (id) => this._keymap[id]!.Primary);
		this.Menu.Items.splice(0, this.Menu.Items.length, ...items);
		this.Widget<IEditorWidgetProps>("DesignerHost").SetProp("shellMenus", JSON.stringify([
			{ Id: "edit", Label: "&Edit", Items: this.Menu.Find("edit")!.Items!.filter((item) => item.Id.includes("preferences")) },
			this.Menu.Find("tools"),
		]));
	}

	private OnMenuInternal(item: FMenuItem): void {
		if (item.Id.startsWith("theme-")) this.ChooseThemeInternal(Number(item.Id.slice("theme-".length)));
		else if (item.Id === "scene-text") this.ShowSceneText();
		else if (item.Id === "save-code") {
			if (this._space === "edit") void this.SaveScene();
			else this.Widget<IEditorWidgetProps>("CodeHost").SetProp("saveRequest", String(++this._saveRequest));
		}
		else if (item.Id === "bake-lighting") void this.BakeLightingInternal();
		else if (item.Id === "continuous-lighting") this.ToggleContinuousLightingInternal();
		else if (item.Id === "cancel-lighting") this._probeBake?.abort();
		else if (item.Id === "project-modules") this.ShowProjectModulesInternal();
		else if (item.Id === "select-modules") this.SelectProjectModulesInternal();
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
		else if (item.Id === "scene-map") this.Widget<IEditorWidgetProps>("SceneMap").SetProp("shown", item.Checked === true);
		else if (item.Id.startsWith("panel-")) this.TogglePanelInternal(item.Id.slice("panel-".length));
	}

	private ChooseThemeInternal(index: number): void {
		const chosen = Themes[index];
		if (!chosen) return;
		SetProgramTheme(chosen.Theme);
		this.Widget<IEditorWidgetProps>("DesignerHost").SetProp("themeIndex", String(index));
		this.Settings.Set("Editor.Theme", chosen.Label);
		for (const item of this.Menu.Find("theme")!.Items!) item.Checked = item.Id === `theme-${index}`;
		this.CodeInternal().SetProp("dark", ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("dark", ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.StatusInternal(chosen.Label);
	}

	/** Shows Scene or Game. Play, Pause and Stop belong to Game. */
	public ShowTab(id: string): void {
		const state = WorkTabState(id);
		if (!state) return;
		for (const tab of state.Tabs) {
			this.Widget<CSLabelController>(tab.Page).SetVisible(tab.PageVisible);
			this.Widget<CSButtonController>(tab.Button).IsDefault = tab.Selected;
		}
		for (const name of SceneTools) this.Widget<CSButtonController>(name).SetVisible(state.Scene);
		for (const name of Transport) this.Widget<CSButtonController>(name).SetVisible(state.Game);
		this.Widget<IEditorWidgetProps>("SceneMap").SetProp("active", state.Scene);
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("active", state.Scene);
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("active", state.Game);
		this.Widget<CSWindowController>("WorkWindow").Title = state.Title;
		this.SyncPlayInternal();
	}

	/** Move, rotate or scale. The gizmo that draws this choice is still ahead. */
	public SetTool(tool: string): void {
		if (tool !== "select" && tool !== "move" && tool !== "rotate" && tool !== "scale" && tool !== "freeflow") return;
		this.Widget<CSButtonController>("BtnSelect").IsDefault = tool === "select";
		this.Widget<CSButtonController>("BtnFreeflow").IsDefault = tool === "freeflow";
		this.Widget<CSButtonController>("BtnMove").IsDefault = tool === "move";
		this.Widget<CSButtonController>("BtnRotate").IsDefault = tool === "rotate";
		this.Widget<CSButtonController>("BtnScale").IsDefault = tool === "scale";
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("tool", tool);
		this.StatusInternal(tool === "freeflow" ? "Freeflow" : tool[0]!.toUpperCase() + tool.slice(1));
	}

	/** World or local axes for the viewport tool. */
	public SetSpace(space: string): void {
		if (space !== "world" && space !== "local") return;
		this.Widget<CSButtonController>("BtnWorld").IsDefault = space === "world";
		this.Widget<CSButtonController>("BtnLocal").IsDefault = space === "local";
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("space", space);
		this.StatusInternal(space === "world" ? "World" : "Local");
	}

	private FramePreviewInternal(target: "selection" | "scene"): void {
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("cameraRequest", `${target}:${++this._cameraRequest}`);
	}

	private RunSceneCommandInternal(command: FEditorSceneCommand): void {
		switch (command) {
			case "create": this.AddEntity(); break;
			case "focus": this.FramePreviewInternal("selection"); break;
			case "frame-all": this.FramePreviewInternal("scene"); break;
			case "duplicate": this.DuplicateEntity(); break;
			case "copy": this.CopyEntity(); break;
			case "cut": this.CutEntity(); break;
			case "paste": this.PasteEntity(); break;
			case "delete": this.DeleteEntity(); break;
			case "unparent": this.ReparentEntityInternal(this._session.Selected, ""); break;
			default: if (command.startsWith("preset:")) this.AddEntity(command.slice(7) as EEntityPreset);
		}
	}

	private ReparentEntityInternal(name: string, parent: string): void {
		if (this._liveOverlay) return;
		this.StatusInternal(this._session.Reparent(name, parent));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Opens an isolated copy of the current game. */
	public async Play(): Promise<void> {
		if (this._projectKind !== "Game") {
			this.StatusInternal("Game preview is not available for Program projects.");
			return;
		}
		if (this._previewRun.State !== "stopped") return;
		const host = (window as Window & {
			cse?: { projects?: {
				PrepareGamePreview?: unknown;
				BeginGamePreviewLog?: (file: string) => Promise<string>;
				EndGamePreviewLog?: (file: string) => Promise<void>;
				ReadGameModuleReadiness?: unknown;
				RetryGameModulePreparation?: unknown;
			}; };
		}).cse;
		if (!this._projectPreview.File
			|| typeof host?.projects?.PrepareGamePreview !== "function"
			|| typeof host?.projects?.ReadGameModuleReadiness !== "function"
			|| (this._moduleReadiness.NeedsRetry
				&& typeof host?.projects?.RetryGameModulePreparation !== "function")) {
			this.StatusInternal("Game preview is not available yet.");
			return;
		}
		this._previewPreparationAbort?.abort();
		const abort = new AbortController();
		this._previewPreparationAbort = abort;
		const request = this._previewRun.Start();
		this.SyncPlayInternal();
		try {
			const url = await this.PrepareGamePreview(abort.signal);
			if (!this._previewRun.IsCurrent(request)) return;
			const sessionUrl = await this._projectPreview.StartLogging(url, host?.projects);
			if (!this._previewRun.IsCurrent(request)) return;
			const address = new URL(sessionUrl);
			if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || address.username || address.password) throw new Error("The game server returned an invalid address.");
			await this._scriptCatalog.RefreshForPlay(abort.signal);
			if (!this._previewRun.IsCurrent(request)) return;
			this.Widget<IEditorWidgetProps>("GameHost").SetProp("url", address.href);
			this._previewRun.Open();
			this.SyncPlayInternal();
		} catch (error) {
			if (!this._previewRun.IsCurrent(request)) return;
			this._projectPreview.StopLogging();
			this._previewRun.Stop();
			this._scriptCatalog.ApplyPending();
			this.SyncPlayInternal();
			this.StatusInternal(`Could not open game preview: ${(error as Error).message}`);
		}
		finally {
			if (this._previewPreparationAbort === abort) {
				this._previewPreparationAbort = undefined;
			}
		}
	}

	public Pause(): void {
		if (this._previewRun.State !== "open") return;
		const request = this._previewPause.Begin();
		if (!request) return;
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("pauseRequest", request);
		this.SyncPlayInternal();
		this.StatusInternal(request.paused ? "Pausing game..." : "Resuming game...");
	}

	private FinishPauseInternal(result: { id: number; ok: boolean }): void {
		if (this._previewRun.State !== "open") return;
		const request = this._previewPause.Finish(result);
		if (!request) return;
		this.ClearPausePropInternal();
		this.SyncPlayInternal();
		this.StatusInternal(result.ok
			? request.paused ? "Game paused." : "Game resumed."
			: "Could not confirm the game state. Stop and reopen the preview.");
	}

	private ClearPausePropInternal(): void {
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("pauseRequest", null);
	}

	/** Sends one saved method body to the open preview. The iframe address stays. */
	private OfferSavedMethodBodyInternal(before: string, after: string): void {
		if (this._previewRun.State !== "open") return;
		const change = DescribeSavedPlayChange(before, after);
		if (change.kind === "unchanged") return;
		if (change.kind === "deferred") {
			const notice = PlayDeferredNotice(this._playMethodRevision);
			this.StatusInternal(notice.message);
			void GetQuasarServices().Notify(notice);
			return;
		}
		this._playMethodLabel = `${change.componentName}.${change.methodName}`;
		const request: FPreviewMethodRequest = {
			id: ++this._methodRequestId,
			componentName: change.componentName,
			methodName: change.methodName,
			body: change.body,
		};
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("methodRequest", request);
	}

	private FinishPreviewMethodBodyInternal(result: { id: number; result: string }): void {
		if (result.id !== this._methodRequestId) return;
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("methodRequest", null);
		if (this._previewRun.State !== "open") return;
		const applied = result.result === "applied";
		if (applied) this._playMethodRevision++;
		const notice = result.result === "managed-deferred" ? PlayDeferredNotice(this._playMethodRevision) : PlayMethodNotice({
			applied,
			revision: this._playMethodRevision,
			label: this._playMethodLabel,
		});
		if (result.result === "failed") {
			notice.message = "Could not confirm C# hot reload. Stop and reopen Play.";
		}
		this.StatusInternal(notice.message);
		void GetQuasarServices().Notify(notice);
	}

	/** Asks the running game for the next authored pose snapshot. */
	private RequestLivePosesInternal(immediate = false): void {
		this._poseRequests.Request(immediate, (request) => {
			this._liveScene.Remember(this._sceneDocuments.Current?.Text);
			const expectedSceneId = this._liveScene.ExpectedSceneId;
			const host = this.Widget<IEditorWidgetProps>("GameHost");
			host.SetProp("poseRequest", {
				...request, ...(expectedSceneId === undefined ? {} : { expectedSceneId }),
				...(host.Properties["active"] === true ? {
					membershipOnly: true as const, knownMembershipRevision: this._liveScene.KnownMembershipRevision,
				} : {}),
			});
		});
	}

	private FinishLivePosesInternal(result: { id: number; snapshot: unknown }): void {
		if (!this._poseRequests.Accept(result.id)) return;
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("poseRequest", null);
		this.AcceptLivePosesInternal(result.snapshot);
		this.RequestLivePosesInternal();
	}

	/**
	 * Applies a snapshot only when it is the current scene in the saved order.
	 * A missing reply keeps the last verified overlay. A mismatch removes it.
	 */
	private AcceptLivePosesInternal(snapshot: unknown): void {
		if (snapshot && typeof snapshot === "object" && (snapshot as { membershipOnly?: unknown }).membershipOnly === true) {
			const members = this._liveScene.MatchMembership(snapshot, this._sceneDocuments.Current?.Text);
			if (members === undefined) return;
			if (!members) { this.ClearLiveOverlayInternal(); return; }
			this._liveOverlay = true;
			this.SetLiveMembershipInternal(JSON.stringify({ hideMissing: true, poses: members }));
			return;
		}
		const matched = this._liveScene.Match(snapshot, this._sceneDocuments.Current?.Text);
		if (matched === undefined) return;
		if (!matched) { this.ClearLiveOverlayInternal(); return; }
		this._liveOverlay = true;
		this.SetLivePosesInternal(JSON.stringify({ hideMissing: true, poses: matched }),
			JSON.stringify({ hideMissing: true, poses: matched.map(({ Name }) => ({ Name })) }));
	}

	/** The graph consumes only verified membership, not moving transforms. */
	private SetLivePosesInternal(value: string, membership = value): void {
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("livePoses", value);
		this.Widget<IEditorWidgetProps>("SceneMap").SetProp("livePoses", value);
		this.SetLiveMembershipInternal(membership);
	}

	private SetLiveMembershipInternal(membership: string): void {
		const graph = this.Widget<IEditorWidgetProps>("GraphList");
		if (graph.Properties["livePoses"] !== membership) graph.SetProp("livePoses", membership);
	}

	private ClearLiveOverlayInternal(): void {
		this._liveOverlay = false;
		this.SetLivePosesInternal("[]");
	}

	private ClearLiveSceneInternal(): void {
		this._liveInspector.Stop();
		this._poseRequests.Reset();
		this._liveScene.Reset();
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("poseRequest", null);
		this.ClearLiveOverlayInternal();
	}

	/** Leaves the game. Scene goes back to editing. */
	public Stop(): void {
		if (this._previewDrain) return;
		if (this._previewRun.State === "open" && this._projectPreview.HasLogging) {
			this.StartWindowDrainInternal();
			return;
		}
		this._projectPreview.StopLogging();
		this.FinishStopInternal();
	}

	/** One in-flight drain is shared by Stop and the window-close request. */
	private StartWindowDrainInternal(): Promise<boolean> {
		if (this._windowDrain) return this._windowDrain;
		const slot: { current?: Promise<boolean> } = {};
		slot.current = this.StopAfterLogDrainInternal().finally(() => {
			if (this._windowDrain === slot.current) this._windowDrain = undefined;
		});
		this._windowDrain = slot.current;
		return slot.current;
	}

	private ListenForWindowCloseDrainInternal(): void {
		const bridge = (window as Window & { cse?: { editorClose?: {
			OnDrain?: (handler: (id: number) => void) => void;
		}; }; }).cse?.editorClose;
		bridge?.OnDrain?.((id) => { void this.DrainForWindowCloseInternal(id); });
	}

	private async DrainForWindowCloseInternal(id: number): Promise<void> {
		const bridge = (window as Window & { cse?: { editorClose?: {
			Finished?: (id: number, ok: boolean) => void;
		}; }; }).cse?.editorClose;
		const pending = this._windowDrain
			?? (this._previewRun.State === "open" && this._projectPreview.HasLogging
				? this.StartWindowDrainInternal()
				: Promise.resolve(true));
		const ok = await pending;
		bridge?.Finished?.(id, ok);
	}

	private async StopAfterLogDrainInternal(): Promise<boolean> {
		const id = this._previewRun.Start();
		const host = this.Widget<IEditorWidgetProps>("GameHost");
		let ok = await new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => this._previewDrain?.finish(false), 2500);
			this._previewDrain = { id, finish: (acknowledged) => {
				clearTimeout(timer);
				resolve(acknowledged);
			} };
			host.SetProp("drainRequest", id);
		});
		if (this._previewRun.IsCurrent(id)) {
			try {
				await this._projectPreview.RevokeLogging();
			} catch { ok = false; }
		}
		if (this._previewDrain?.id === id) this._previewDrain = undefined;
		if (!this._previewRun.IsCurrent(id)) return false;
		host.SetProp("drainRequest", null);
		this.FinishStopInternal();
		if (!ok) this.StatusInternal("Game log delivery was not fully acknowledged.");
		return ok;
	}

	private FinishStopInternal(): void {
		this._previewPreparationAbort?.abort();
		this._previewPreparationAbort = undefined;
		this._previewRun.Stop();
		this._scriptCatalog.ApplyPending();
		this._previewPause.Reset(null);
		this.ClearPausePropInternal();
		this._methodRequestId++;
		this._playMethodRevision = 0;
		this._playMethodLabel = "";
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("methodRequest", null);
		this.ClearLiveSceneInternal();
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("url", "");
		this.SyncPlayInternal();
	}

	private SyncPlayInternal(): void {
		this.Widget<CSWindowController>("EditSpace").KeepMountedWhenHidden = this._previewRun.State === "open";
		this.SyncContinuousBakeInternal();
		const host = (window as Window & {
			cse?: { projects?: {
				PrepareGamePreview?: unknown;
				ReadGameModuleReadiness?: unknown;
				RetryGameModulePreparation?: unknown;
			}; };
		}).cse;
		const play = this.Widget<CSButtonController>("BtnPlay");
		play.Label = this._moduleReadiness.NeedsRetry ? "Retry" : "Play";
		play.SetEnabled(
			this._projectKind === "Game"
				&& this._previewRun.State === "stopped"
				&& this._projectPreview.File !== null
				&& typeof host?.projects?.PrepareGamePreview === "function"
				&& typeof host?.projects?.ReadGameModuleReadiness === "function"
				&& (!this._moduleReadiness.NeedsRetry
					|| typeof host?.projects?.RetryGameModulePreparation === "function"),
		);
		this.Widget<CSButtonController>("BtnStop").SetEnabled(this._previewRun.State !== "stopped");
		const pause = this.Widget<CSButtonController>("BtnPause");
		pause.Label = this._previewPause.Paused ? "Resume" : "Pause";
		pause.SetEnabled(this._previewRun.State === "open" && this._previewPause.CanRequest);
		this.Widget<CSLabelController>("PageScene").Label = "Scene";
		const tab = this.Widget<CSWindowController>("WorkWindow").Title === "Game" ? "game" : "scene";
		const label = this._previewRun.State === "starting" ? "Starting game preview..." : "Game preview is not available yet.";
		this.Widget<CSLabelController>("PageGame").Label = label;
		this.Widget<CSLabelController>("PageGame").SetVisible(tab === "game" && this._previewRun.State !== "open");
		this.StatusInternal(tab === "game" ? this._previewRun.State === "starting" ? label : "Game" : "Scene");
	}

	/** One workspace fills the shell. Monaco mounts only in Code. */
	public ShowWorkspace(id: string): void {
		const plugin = this._pluginTab?.Id === id ? this._pluginTab : null;
		const selected = plugin ? null : Workspaces.find((space) => space.Id === id);
		if (!plugin && !selected) return;
		if (selected && !this.WorkspaceOnInternal(id)) { this.OpenTool(id); return; }
		this._space = id;
		this._drawerOverTool = this._contentDrawer && id !== "edit";
		for (const space of Workspaces) {
			this.Widget<CSWindowController>(space.Window).SetVisible(space.Id === id || (space.Id === "edit" && this._drawerOverTool));
			this.Widget<CSButtonController>(space.Button).IsDefault = space.Id === id;
		}
		document.querySelector(".win-root")?.classList.toggle("editor-browser-over-tool", this._drawerOverTool);
		const pluginOn = plugin !== null;
		this.Widget<CSWindowController>("PluginSpace").SetVisible(pluginOn);
		this.Widget<CSButtonController>("BtnPlugin").IsDefault = pluginOn;
		this.Widget<CSButtonController>("BtnPlugin").SetVisible(this.PluginTabPinnedInternal());
		this.CodeInternal().SetProp("active", false);
		this.CodeInternal().SetProp("dark", ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.Widget<IEditorWidgetProps>("DesignerHost").SetProp("shown", id === "design");
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("shown", id === "code");
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("dark", ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		const save = this.Menu.Find("save-code");
		if (save) save.Disabled = id !== "code" && !(id === "edit" && this._sceneDocuments.Current);
		this.StatusInternal(plugin?.Label ?? selected!.Label);
		if (this._contentDrawer) this.QueueContentTitlebarInternal();
	}

	/** Hides the centered buttons while Editor is the only workspace left on. */
	private ApplyWorkspacesInternal(): void {
		const onPlugin = this.PluginTabPinnedInternal() && this._space === this._pluginTab!.Id;
		const onFixed = Workspaces.some((space) => space.Id === this._space && this.WorkspaceOnInternal(space.Id));
		if (!onPlugin && !onFixed) this.ShowWorkspace("edit");
		const several = Workspaces.filter((space) => this.WorkspaceOnInternal(space.Id)).length + (this.PluginTabPinnedInternal() ? 1 : 0) > 1;
		this.Widget<CSWindowController>("WorkspaceBar").SetVisible(several);
		for (const space of Workspaces) {
			this.Widget<CSButtonController>(space.Button).SetVisible(this.WorkspaceOnInternal(space.Id));
			this.Widget<CSButtonController>(space.Button).IsDefault = space.Id === this._space;
		}
		this.Widget<CSButtonController>("BtnPlugin").SetVisible(this.PluginTabPinnedInternal());
		this.Widget<CSButtonController>("BtnPlugin").IsDefault = onPlugin;
		if (this._pluginTab) this.Widget<CSButtonController>("BtnPlugin").Label = this._pluginTab.Label;
	}

	private WorkspaceOnInternal(id: string): boolean {
		return WorkspaceEnabled(id, (key) => this.Settings.Get(key, true) === true);
	}

	public OpenPreferences(kind: "Editor" | "Project"): CSPreferences {
		return new CSPreferences(this.Document, kind, {
			FontSize: Number(this.Settings.Get("Editor.FontSize", 14)),
			UiScale: Number(this.Settings.Get("Editor.UiScale", 100)) || 100,
			Keymap: JSON.stringify(this._keymap),
			Palette: [
				{ Id: "Design", Label: "UI Designer", On: this.WorkspaceOnInternal("design") },
				{ Id: "Code", Label: "Code", On: this.WorkspaceOnInternal("code") },
				...PluginCatalog.map((plugin) => ({ Id: plugin.Id, Label: plugin.Label, On: this.PluginPinned(plugin.Id) })),
			],
			LoadPlugins: (content) => this.LoadProjectPlugins(content),
			Plugins: () => this.PluginPreferences(),
			TogglePlugin: (id, enabled) => this.SetPluginEnabled(id, enabled),
			SaveEditor: async (font, scale, palette, keymap) => {
				this.Settings.Set("Editor.FontSize", font);
				this.Settings.Set("Editor.UiScale", scale);
				this.Settings.Set("Editor.Keymap", keymap);
				this._keymap = ReadKeymap(keymap);
				this.Settings.Set("Editor.Workspace.Design", palette["Design"] === true);
				this.Settings.Set("Editor.Workspace.Code", palette["Code"] === true);
				for (const plugin of PluginCatalog) this.Settings.Set(`Editor.ToolPalette.${plugin.Id}`, palette[plugin.Id] === true);
				this.ApplyFontSizeInternal(); this.ApplyUiScaleInternal(); this.ApplyWorkspacesInternal();
				this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("keymap", JSON.stringify(this._keymap));
				this.BuildMenuInternal(this.ThemeIndexInternal());
				await this.Settings.Flush();
			},
		});
	}

	private ApplyFontSizeInternal(): void {
		const size = Math.max(11, Math.min(24, Number(this.Settings.Get("Editor.FontSize", 14)) || 14));
		document.documentElement.style.setProperty("--editor-font-size", `${size}px`);
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("fontSize", String(size));
	}

	private ApplyUiScaleInternal(): void {
		const percent = Math.max(50, Math.min(200, Number(this.Settings.Get("Editor.UiScale", 100)) || 100));
		document.documentElement.style.setProperty("--editor-ui-scale", String(percent / 100));
	}

	/** Palette visibility never determines whether a tool can be launched. */
	public OpenTool(id: string): void {
		const route = ResolveToolRoute(
			id, PluginCatalog, this._pluginTab,
			(key) => this.WorkspaceOnInternal(key), (key) => this.PluginOn(key), (key) => this.PluginPinned(key),
		);
		if (!route) return;
		switch (route.Kind) {
			case "workspace": this.ShowWorkspace(route.Id); return;
			case "built-in": {
				const design = route.Id === "design";
				const { Title, Name, Type } = route.Window;
				this.OpenToolDialogInternal(Title, Name, Type, {
					shown: true, path: design ? this._designPath : this._codePath, themeIndex: String(this.ThemeIndexInternal()), fontSize: String(this.Settings.Get("Editor.FontSize", 14)), dark: ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true,
					...design ? { menuTarget: "" } : {},
				});
				return;
			}
			case "disabled": this.StatusInternal(`Enable ${route.Label} in Project Preferences.`); return;
			case "plugin-tab":
				this.OpenToolDialogInternal(route.Plugin.Label, "DetachedPlugin", "project:PluginSurface", { text: route.Text }, window.innerWidth, route.Plugin.Id);
				return;
			case "plugin":
				OpenDetachedPlugin(route.Plugin, (text) =>
					this.OpenToolDialogInternal(route.Plugin.Label, "DetachedPlugin", "project:PluginSurface", { text }, window.innerWidth, route.Plugin.Id),
				(text) => this.StatusInternal(text));
		}
	}

	private OpenToolDialogInternal(title: string, name: string, type: string, props: Record<string, string | boolean>, width = window.innerWidth, pluginId = ""): CSUiDocument | null {
		if (this._toolDocument && !this._toolDocument.Closed) return null;
		const layout = BuildToolWindowLayout(title, name, type, props, Math.min(width, window.innerWidth), window.innerHeight);

		const closed = this.ShowDialog(ParseLayout(JSON.stringify(layout), this.Document.Widgets));
		const tool = this.Document.Dialogs!.Open.at(-1)!.Document!;
		this._toolDocument = tool;
		this._toolPluginId = pluginId;
		void closed.then(() => {
			if (this._toolDocument !== tool) return;
			this._toolDocument = null;
			this._toolPluginId = "";
		});
		// Host-only properties intentionally stay out of the designer's public schema.
		for (const [key, value] of Object.entries(props)) tool.Controller<IEditorWidgetProps>(name).SetProp(key, value);
		GuardToolWindowClose(tool, name, async () =>
			await this.MessageBox("Discard unsaved changes and close this tool?", title, EMessageBoxButtons.YesNo) === EMessageBoxResult.Yes,
		);
		tool.Controller<CSButtonController>("CloseTool").Focus();
		FocusModal(tool, "ToolRoot");
		return tool;
	}

	/** Loads enabled plugins from the catalog. Settings toggle them without editing this file. */
	public LoadPlugins(): void {
		this._pluginLifecycle.Sync((id) => this.PluginOn(id), (id) => {
			if (this._toolPluginId === id) this._toolDocument?.Close();
		});
		this.ApplyWorkspacesInternal();
	}

	public PluginOn(id: string): boolean {
		return this._projectPlugins.IsEnabled(id);
	}

	public PluginPinned(id: string): boolean {
		const plugin = PluginCatalog.find((entry) => entry.Id === id);
		return this.Settings.Get(`Editor.ToolPalette.${id}`, this.Settings.Get(`Editor.Plugins.${id}`, plugin?.EnabledByDefault ?? true)) === true;
	}
	private PluginTabPinnedInternal(): boolean { return this._pluginTabs.IsPinned((owner) => this.PluginPinned(owner)); }

	public PluginPreferences(): FPluginPreference[] {
		return PluginCatalog.map((plugin) => ({ Id: plugin.Id, Label: plugin.Label, Version: plugin.Version ?? "", Author: plugin.Author ?? "", Enabled: this.PluginOn(plugin.Id) }));
	}

	public async LoadProjectPlugins(content: readonly string[]): Promise<void> {
		if (!await this._projectPlugins.Load(content)) return;
		this.LoadPlugins(); this.BuildMenuInternal(this.ThemeIndexInternal());
	}

	public async SetPluginEnabled(id: string, enabled: boolean): Promise<void> {
		if (!await this._projectPlugins.SetEnabled(id, enabled)) return;
		this.LoadPlugins(); this.BuildMenuInternal(this.ThemeIndexInternal());
	}

	/** Host surface passed to plugins. Tests call it to cover add/remove edges. */
	public PluginHost(owner = ""): IEditorPluginHost {
		return {
			AddTab: (tab) => {
				this._pluginTabs.Set(tab, owner);
				this.Widget<IEditorWidgetProps>("PluginSurface").SetProp("text", tab.Text);
				this.Widget<CSButtonController>("BtnPlugin").Label = tab.Label;
				this.Widget<CSButtonController>("BtnPlugin").SetVisible(true);
				this.ApplyWorkspacesInternal();
			},
			RemoveTab: (id) => {
				if (!this._pluginTabs.Matches(id)) return;
				if (this._space === id) this.ShowWorkspace("edit");
				this._pluginTabs.Clear();
				this.Widget<IEditorWidgetProps>("PluginSurface").SetProp("text", "");
				this.Widget<CSWindowController>("PluginSpace").SetVisible(false);
				this.Widget<CSButtonController>("BtnPlugin").SetVisible(false);
				this.ApplyWorkspacesInternal();
			},
			Status: (message) => this.StatusInternal(message),
		};
	}

	/** Shows Content or Source. Both stay at the bottom of the content browser. */
	public ShowBrowser(id: string): void {
		const selected = BrowserTabs.find((tab) => tab.Id === id);
		if (!selected) return;
		for (const tab of BrowserTabs) {
			this.Widget<CSLabelController>(tab.Page).SetVisible(tab.Id === id);
			this.Widget<CSButtonController>(tab.Button).IsDefault = tab.Id === id;
		}
		this.Widget<IEditorWidgetProps>("BrowserList").SetProp("mode", id);
		this._browser = selected.Id;
		this.StatusInternal(selected.Label);
	}

	/** Selects one entity and shows its Expose fields. */
	public SelectEntity(name: string): void {
		if (!this._session.Select(name)) return;
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
		this.StatusInternal(name || "Selection cleared");
	}

	public EditPreview(edit: FPreviewEdit): void {
		this.StatusInternal(this._session.EditWorldPreview(edit));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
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
			this.StatusInternal("That position is not a number.");
			return;
		}
		if (!name || !Number.isFinite(x) || !Number.isFinite(y)) {
			this.StatusInternal("That position is not a number.");
			return;
		}
		this.StatusInternal(this._session.Move(name, x, -y));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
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
			this.StatusInternal("That position is not a number.");
			return;
		}
		if (!axis || !Number.isFinite(delta)) {
			this.StatusInternal("That position is not a number.");
			return;
		}
		const mark = this._session.Marks().find((entry) => entry.Name === this._session.Selected);
		if (!mark) {
			this.StatusInternal("That entity has no position.");
			return;
		}
		const x = axis === "x" ? mark.X + delta : mark.X;
		const z = axis === "y" ? mark.Z - delta : mark.Z;
		this.StatusInternal(this._session.Move(this._session.Selected, x, z));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	public Undo(): void {
		this.StatusInternal(this._session.Undo());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	public Redo(): void {
		this.StatusInternal(this._session.Redo());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Moves the selected entity one step in the graph. The payload is "-1" or "1". */
	public OrderSelection(delta: string): void {
		if (delta !== "-1" && delta !== "1") {
			this.StatusInternal("That move is not a step.");
			return;
		}
		this.StatusInternal(this._session.Reorder(delta === "-1" ? -1 : 1));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	private SyncHistoryInternal(): void {
		this.Menu.Find("undo")!.Disabled = !this._session.CanUndo();
		this.Menu.Find("redo")!.Disabled = !this._session.CanRedo();
		this.Menu.Find("duplicate-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("copy-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("cut-entity")!.Disabled = this._session.Selected === "";
		this.Menu.Find("paste-entity")!.Disabled = !this._session.CanPaste();
		for (const widget of ["GraphList", "ViewportHost"]) {
			this.Widget<IEditorWidgetProps>(widget).SetProp("canPaste", this._session.CanPaste());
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
			this.StatusInternal("That field is not on this entity.");
			return;
		}
		if (!declared) { this.StatusInternal("That field is not on this entity."); return; }
		this.StatusInternal(this._session.Edit(declared, text));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Opens maps in the scene workspace, UI documents in the designer, and scripts in Code. */
	public async OpenPath(path: string): Promise<void> {
		this._mapInspectionRequest++;
		this.StatusInternal(path);
		if (IsMapPath(path)) {
			await this.OpenScene(path);
			return;
		}
		if (path.endsWith(".ui.json")) {
			await this.OpenDesign(path);
			return;
		}
		if (/\.(ts|cts|mts|cs|js|json|contract|cstables|csedata|csebake)$/i.test(path)) {
			await this.OpenCode(path);
			return;
		}
	}

	private async InspectMapInternal(path: string): Promise<void> {
		if (!IsMapPath(path) || !this._content.includes(path)) return;
		const request = ++this._mapInspectionRequest;
		const pane = this.Widget<IEditorWidgetProps>("InspectorPane");
		pane.SetProp("mapPreview", JSON.stringify({ path, loading: true }));
		const file = await OpenSceneDocument(path, true);
		if (request !== this._mapInspectionRequest || !this._content.includes(path)) return;
		if ("Error" in file) pane.SetProp("mapPreview", JSON.stringify({ path, error: file.Error }));
		else {
			if (file.Preview) this._mapPreviews.set(path, file.Preview);
			else this._mapPreviews.delete(path);
			this.ShowMapStatsInternal(path, path === this._sceneDocuments.Current?.Path ? this._session.Scene.Entities : file.Entities);
		}
	}

	private async SaveMapCaptureInternal(request: number, image: string): Promise<void> {
		const pending = this._pendingMapCapture;
		if (!pending || pending.request !== request || request !== this._mapInspectionRequest) return;
		this._pendingMapCapture = undefined;
		if (!image.startsWith("data:image/png;base64,")) {
			this.ShowMapStatsInternal(pending.path, this._session.Scene.Entities, "The active viewport could not capture a preview.");
			return;
		}
		const project = this._browserMutationRevision;
		this._savingMapPreview = true;
		const saved = await WriteMapPreview(pending.path, image);
		this._savingMapPreview = false;
		if (project !== this._browserMutationRevision) return;
		if (saved) this._mapPreviews.set(pending.path, image);
		if (request === this._mapInspectionRequest) {
			this.ShowMapStatsInternal(pending.path, this._session.Scene.Entities, saved ? undefined : "The map preview could not be saved.");
		}
	}

	private CaptureFirstMapPreviewInternal(path: string): void {
		if (!IsMapPath(path) || !this._content.includes(path) || this._savingMapPreview) return;
		if (this._sceneDocuments.Current?.Path === path) {
			this.ShowWorkspace("edit");
			this.UpdateMapPreviewInternal(path);
		} else void this.OpenScene(path, this._mapInspectionRequest);
	}

	private ShowMapStatsInternal(path: string, entities: readonly { Components: readonly unknown[] }[], error?: string): void {
		this.Widget<IEditorWidgetProps>("InspectorPane").SetProp("mapPreview", JSON.stringify({
			path, stats: { entities: entities.length, components: entities.reduce((total, entity) => total + entity.Components.length, 0) },
			image: this._mapPreviews.get(path), error,
		}));
	}

	private UpdateMapPreviewInternal(path: string): void {
		if (!IsMapPath(path) || !this._content.includes(path) || this._savingMapPreview) return;
		const request = ++this._mapInspectionRequest;
		this._pendingMapCapture = undefined;
		if (this._sceneDocuments.Current?.Path !== path || this._space !== "edit") {
			const error = "Open this map in the Scene viewport before updating its preview.";
			const pane = this.Widget<IEditorWidgetProps>("InspectorPane");
			const current = JSON.parse(String(pane.Properties["mapPreview"] || "{}")) as { path?: string };
			pane.SetProp("mapPreview", JSON.stringify({ ...(current.path === path ? current : {}), path, error }));
			return;
		}
		this._pendingMapCapture = { request, path };
		this.Widget<IEditorWidgetProps>("ViewportHost").SetProp("mapCaptureRequest", request);
	}

	/** Loads a UI document into the designer workspace. */
	public async OpenDesign(path: string): Promise<void> {
		const request = ++this._designOpenRequest;
		this._designPath = path;
		this.OpenTool("design");
		if (!this.WorkspaceOnInternal("design")) return;
		try {
			const text = await ReadEditorText(path);
			if (request !== this._designOpenRequest || text === undefined) return;
			this.ShowDesignTextInternal(path, text);
		} catch {
			// The designer tab still opens when the file cannot be fetched.
		}
	}

	private ShowDesignTextInternal(path: string, text: string): void {
		const props = BuildDesignerPreview(path, text);
		if (!props) return;
		const preview = this.Widget<IEditorWidgetProps>("DesignPreview");
		for (const [key, value] of Object.entries(props)) preview.SetProp(key, value);
		this.Widget<IEditorWidgetProps>("DesignerHost").SetProp("path", path);
		this._designPath = path;
		this.Menu.Find("design-window")!.Disabled = false;
		this.StatusInternal(props.title);
	}

	/** Shows the current scene fixture text in the Code workspace. */
	public ShowSceneText(): void {
		const text = this._session.Write();
		if (!this.WorkspaceOnInternal("code")) { this.OpenToolDialogInternal("Scene text", "CodeSurface", "project:CodeSurface", { path: "Scene", text, language: "typescript", active: true, dark: true }); return; }
		this._codeOpenRequest++;
		this.OpenTool("code");
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("shown", false);
		this.Menu.Find("save-code")!.Disabled = true;
		this.CodeInternal().SetProp("path", "Scene");
		this.CodeInternal().SetProp("text", text);
		this.CodeInternal().SetProp("language", "typescript");
		this.CodeInternal().SetProp("active", true);
		this.CodeInternal().SetProp("dark", ProgramLook().Kit !== EWinKit.Classic && ProgramLook().Tailwind?.Dark === true);
		this.StatusInternal("Scene text");
	}

	/** Loads a Source file into Monaco on the Code workspace. */
	public async OpenCode(path: string, line = 0): Promise<void> {
		const request = ++this._codeOpenRequest;
		this._codePath = path;
		this.BuildMenuInternal(this.ThemeIndexInternal());
		this.OpenTool("code");
		if (!this.WorkspaceOnInternal("code")) return;
		try {
			const text = await ReadEditorText(path);
			if (request !== this._codeOpenRequest) return;
			if (text === undefined) {
				this.StatusInternal("That file could not be opened.");
				return;
			}
			this.ShowCodeTextInternal(path, text, line);
		} catch {
			if (request === this._codeOpenRequest) this.StatusInternal("That file could not be opened.");
		}
	}

	private InvalidateTextOpensInternal(): void {
		this._codeOpenRequest++;
		this._designOpenRequest++;
	}

	private _probeBake?: AbortController;
	private _bakeRevision: number | null = 0;
	private _backgroundBake = false;
	private _viewportBusy = false;
	private _continuousLighting = !this.LightingPreferenceHostInternal() && globalThis.localStorage?.getItem("cse-editor-continuous-lighting") === "true";
	private readonly _continuousBake = new CSContinuousProbeBake(async (path, signal) => {
		this._backgroundBake = true;
		this.BuildMenuInternal(this.ThemeIndexInternal());
		try {
			const { RunEditorProbeBake } = await import("./RunEditorProbeBake.ts");
			await RunEditorProbeBake(path, signal, "continuous");
			if (!signal.aborted) this.StatusInternal("Lighting baked.");
		} finally {
			this._backgroundBake = false;
			if (this._bakeRevision !== null) this.BuildMenuInternal(this.ThemeIndexInternal());
		}
	}, (_path, error) => this.StatusInternal(error instanceof Error ? error.message : "Lighting bake failed."));

	private IsProbeBakeDocumentInternal(path: string): boolean {
		return this._lightingAvailable && path.toLowerCase().endsWith(".csebake");
	}

	private _lightingAvailable = false;

	private SetLightingAvailableInternal(available: boolean): void {
		this._lightingAvailable = available;
		if (this._bakeRevision !== null) this._bakeRevision++;
		this._probeBake?.abort();
		this._continuousBake.Reset();
		this._continuousBake.SetContinuous(available && this._continuousLighting);
		this.BuildMenuInternal(this.ThemeIndexInternal());
	}

	private SyncContinuousBakeInternal(): void {
		this._continuousBake.SetBusy(this._viewportBusy || !!this._probeBake || this._previewRun.State !== "stopped");
	}

	private _lightingPreferenceRevision = 0;

	private LightingPreferenceHostInternal() {
		return (globalThis as typeof globalThis & { cse?: {
			lightingBake?: { Read(): Promise<boolean>; Write(continuous: boolean): Promise<void>; };
		}; }).cse?.lightingBake;
	}

	private async LoadLightingPreferenceInternal(): Promise<void> {
		const host = this.LightingPreferenceHostInternal();
		if (!host) return;
		const revision = this._lightingPreferenceRevision;
		try {
			const continuous = await host.Read();
			if (revision !== this._lightingPreferenceRevision) return;
			this._continuousLighting = continuous;
			this._continuousBake.SetContinuous(this._lightingAvailable && continuous);
			this.BuildMenuInternal(this.ThemeIndexInternal());
		} catch {
			if (revision === this._lightingPreferenceRevision) this.StatusInternal("Could not read the lighting bake preference.");
		}
	}

	private ToggleContinuousLightingInternal(): void {
		if (!this._lightingAvailable) return;
		const revision = ++this._lightingPreferenceRevision;
		this._continuousLighting = !this._continuousLighting;
		const host = this.LightingPreferenceHostInternal();
		if (host) {
			void host.Write(this._continuousLighting).catch(() => {
				if (revision === this._lightingPreferenceRevision) this.StatusInternal("Could not save the lighting bake preference.");
			});
		} else globalThis.localStorage?.setItem("cse-editor-continuous-lighting", String(this._continuousLighting));
		this._continuousBake.SetContinuous(this._continuousLighting);
		this.BuildMenuInternal(this.ThemeIndexInternal());
		this.StatusInternal(this._continuousLighting ? "Continuous lighting bake enabled." : "Manual lighting bake enabled.");
	}

	private async BakeLightingInternal(): Promise<void> {
		const revision = this._bakeRevision;
		if (revision === null || this._probeBake || this._backgroundBake || !this.IsProbeBakeDocumentInternal(this._codePath)) return;
		const path = this._codePath;
		const request = new AbortController();
		this._probeBake = request;
		this.SyncContinuousBakeInternal();
		this.BuildMenuInternal(this.ThemeIndexInternal());
		this.StatusInternal("Baking lighting from saved settings...");
		try {
			const { RunEditorProbeBake } = await import("./RunEditorProbeBake.ts");
			await RunEditorProbeBake(path, request.signal);
			request.signal.throwIfAborted();
			this.StatusInternal("Lighting baked.");
		} catch (error) {
			if (revision === this._bakeRevision) {
				this.StatusInternal(request.signal.aborted ? "Lighting bake cancelled." : error instanceof Error ? error.message : "Lighting bake failed.");
			}
		} finally {
			delete this._probeBake;
			if (this._bakeRevision !== null) {
				this.SyncContinuousBakeInternal();
				this.BuildMenuInternal(this.ThemeIndexInternal());
			}
		}
	}

	private ShowCodeTextInternal(path: string, text: string, line = 0): void {
		const sourceLine = line > 0 ? String(line) : "";
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("shown", true);
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("path", path);
		this.Widget<IEditorWidgetProps>("CodeHost").SetProp("line", sourceLine);
		const props = BuildCodeSurfaceProps(path, text, ProgramLook());
		const code = this.CodeInternal();
		for (const [key, value] of Object.entries(props)) code.SetProp(key, value);
		code.SetProp("line", sourceLine);
		this.StatusInternal(path);
	}

	/** Writes one template into the selected folder. The list changes only after the file is on disk. */
	public async CreateBrowserItem(payload: string): Promise<void> {
		const revision = this._browserMutationRevision;
		const saved = await CreateEditorBrowserItem(payload, this._browser);
		if (revision !== this._browserMutationRevision) return;
		if ("Error" in saved) { this.StatusInternal(saved.Error); return; }
		if (saved.Path.endsWith("/")) {
			await this._folderColors.RegisterCreatedFolder(saved.Path);
			if (revision !== this._browserMutationRevision) return;
		}
		const list = saved.Root === "source" ? this._source : this._content;
		if (!list.includes(saved.Path)) {
			if (saved.Root === "source") this._source = [...this._source, saved.Path];
			else this._content = [...this._content, saved.Path];
		}
		this.ShowEntityInternal();
		this.StatusInternal(saved.Path);
	}

	public async RenameBrowserEntry(payload: string): Promise<void> {
		const request = JSON.parse(payload) as { Path: string; Name: string; };
		if (request.Path.endsWith("/")) {
			await this._folderColors.RunFolderRename(() => this.RenameBrowserEntryInternal(request));
		} else {
			await this.RenameBrowserEntryInternal(request);
		}
	}

	private async RenameBrowserEntryInternal(request: { Path: string; Name: string; }): Promise<void> {
		const revision = this._browserMutationRevision;
		const browser = this.Widget<IEditorWidgetProps>("BrowserList");
		const openPaths = [this._sceneDocuments.Current?.Path ?? "", this._designPath, String(this.CodeInternal().Properties["path"] ?? "")];
		const result = await RenameEditorBrowserEntry(request, openPaths);
		if (revision !== this._browserMutationRevision) return;
		if ("Path" in result) {
			const renamed = result.Remap;
			this._content = this._content.map(renamed);
			this._source = this._source.map(renamed);
			const remap = (entry: FProjectTypeBody) => entry.Path ? { ...entry, Path: renamed(entry.Path) } : entry;
			this._baseTypes = this._baseTypes.map(remap);
			this._projectScriptTypes = this._projectScriptTypes.map(remap);
			this._types = this._types.map(remap);
			if (request.Path.endsWith("/")) this._folders.Move(request.Path, result.Path);
			this.ShowEntityInternal();
		}
		this.StatusInternal("Path" in result ? result.Path : result.Error);
		browser.SetProp("renameResult", JSON.stringify({ From: request.Path, ...("Path" in result ? { Path: result.Path } : result), Revision: ++this._renameRequest }));
	}

	public ImportBrowserItem(payload: unknown): Promise<void> {
		return this._modelImports.ImportBrowserItem(payload);
	}

	public PlaceModel(path: string): void {
		if (!this._sceneDocuments.Current) { this.StatusInternal("Open a scene before adding a model."); return; }
		if (!this._content.includes(path)) { this.StatusInternal("Choose a model in Content."); return; }
		this.StatusInternal(this._session.PlaceModel(path));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	public ImportModelFolder(payload: unknown): Promise<void> {
		return this._modelImports.ImportModelFolder(payload);
	}

	public ColorFolder(payload: string): Promise<void> {
		return this._folderColors.ColorFolder(payload);
	}

	public ResetFolderColor(path: string): Promise<void> {
		return this._folderColors.ResetFolderColor(path);
	}

	public LoadFolders(): Promise<void> {
		return this._folderColors.LoadFolders();
	}

	/** Opens the current UI document in another window. The same file is selected there. */
	public OpenDesignerWindow(): void {
		if (!this._designPath) {
			this.StatusInternal("Open a UI document first.");
			return;
		}
		const url = new URL(location.href);
		url.searchParams.set("design", this._designPath);
		const opened = window.open(url.toString(), "cse-designer");
		this.StatusInternal(opened ? "Designer window opened" : "The designer window was blocked.");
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
		this._session = new CSSceneEditorSession(text);
		this.ShowEntityInternal();
		this.StatusInternal(this._session.Selected);
		this.SyncHistoryInternal();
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
		this._session = new CSSceneEditorSession(text, "", "");
		this._session.SetTypes(this._types);
		this.ShowEntityInternal();
		this.StatusInternal(this._session.Selected || "Scene is empty.");
		this.SyncHistoryInternal();
	}

	/** Opens an exact source document. An unsuccessful open leaves the active scene intact. */
	public async OpenScene(path = "", captureForInspection?: number): Promise<void> {
		if (this._sceneDocuments.Current?.Changed(this._session.Scene.Entities) && !window.confirm("This scene has unsaved changes. Discard them and open another scene?")) return;
		await this._sceneDocuments.Open(path, () => this.StatusInternal("Opening scene..."), (result) => {
			if (captureForInspection !== undefined && captureForInspection !== this._mapInspectionRequest) return;
			if ("Error" in result) this.StatusInternal(result.Error);
			else {
				this.LoadSceneFile(result);
				if (captureForInspection !== undefined) this.UpdateMapPreviewInternal(path);
			}
		});
	}

	public LoadSceneFile(file: FSceneFile): void {
		this._sceneDocuments.Switch(file);
		this._session = new CSSceneEditorSession({ Entities: structuredClone(file.Entities) }, "", "");
		this._session.SetTypes(this._types);
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
		this.Widget<CSWindowController>("WorkWindow").Title = "Preview";
		this.ShowWorkspace("edit");
		this.StatusInternal(`Opened ${file.Path}`);
	}

	public async SaveScene(): Promise<void> {
		if (!this._sceneDocuments.Current) { this.StatusInternal("Open a scene before saving."); return; }
		const file = this._sceneDocuments.Current;
		this.StatusInternal("Saving scene...");
		const message = await file.Save(this._session.Scene.Entities);
		if (this._sceneDocuments.Current === file) this.StatusInternal(message);
	}

	/** Startup has no sample project fallback when the host is unavailable. */
	public ClearProject(): void {
		this._previewDrain?.finish(false);
		this._projectKind = "Game";
		this._previewPreparationAbort?.abort();
		this._previewPreparationAbort = undefined;
		this._moduleReadiness.SetProject();
		this._projectPlugins.ResetProject();
		this._browserMutationRevision++;
		this._folderColors.ResetProject();
		this._modelImports.Invalidate();
		this.InvalidateTextOpensInternal();
		this.InvalidateProjectModulesInternal();
		this._moduleRuleFiles = [];
		this._moduleSummary = undefined;
		this._engineModules = [];
		this._projectScriptEntries = [];
		this._managedProjectComponents = [];
		this.SetLightingAvailableInternal(false);
		this._previewRun.Stop();
		this._previewPause.Reset(null);
		this.ClearPausePropInternal();
		this._methodRequestId++;
		this._playMethodRevision = 0;
		this._playMethodLabel = "";
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("methodRequest", null);
		this.ClearLiveSceneInternal();
		this.Widget<IEditorWidgetProps>("GameHost").SetProp("url", "");
		this._projectPreview.SetProject();
		this._projectFile = "";
		this._baseTypes = [];
		this._projectScriptTypes = [];
		this._types = [];
		this._session.SetTypes([]);
		this._compileStatus.SetProject();
		this._projectLog.SetProject();
		this._scriptCatalog.SetProject();
		this._mapPreviews.clear();
		this._pendingMapCapture = undefined;
		this._sceneDocuments.Switch();
		this._content = [];
		this._source = [];
		this.SyncPlayInternal();
		this.UseOutline([]);
		this.Widget<CSWindowController>("WorkWindow").Title = "Preview";
		this.ShowWorkspace("edit");
		this.StatusInternal("Open a project to begin.");
	}

	/** Adds a catalog component to the selected entity. */
	public AddToSelection(name: string): void {
		this.ComponentChangeInternal(this._session.Add(name), name + " added");
	}

	/** Removes one component from the selected entity. */
	public RemoveFromSelection(type: string): void {
		this.ComponentChangeInternal(this._session.Remove(type), type + " removed");
	}

	/** Adds one copied item to an editable list. */
	public AppendList(declared: string): void {
		this.StatusInternal(this._session.Append(declared));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	public MoveListItem(declared: string, direction: -1 | 1): void {
		this.StatusInternal(this._session.MoveListItem(declared, direction));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	private ChangeDictionaryEntryInternal(payload: string, add: boolean): void {
		const { Declared, Key } = JSON.parse(payload) as { Declared: string; Key: string; };
		const status = add ? this._session.AddDictionaryEntry(Declared, Key)
			: this._session.RemoveDictionaryEntry(Declared, Key);
		this.StatusInternal(status);
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Removes one item from an editable list. */
	public DropListItem(declared: string): void {
		this.StatusInternal(this._session.DropItem(declared));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Adds an entity from a preset and selects it. */
	public AddEntity(preset?: EEntityPreset): void {
		this.StatusInternal(this._session.Create(preset, IsMapPath(this._sceneDocuments.Current?.Path ?? "")));
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Copies the selected entity and selects the copy. */
	public DuplicateEntity(): void {
		this.StatusInternal(this._session.Duplicate());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Puts the selected entity on the editor clipboard. */
	public CopyEntity(): void {
		this.StatusInternal(this._session.Copy());
		this.SyncHistoryInternal();
	}

	/** Copies the selected entity and removes it from the list. */
	public CutEntity(): void {
		this.StatusInternal(this._session.Cut());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Inserts the clipboard entity after the selection. */
	public PasteEntity(): void {
		this.StatusInternal(this._session.Paste());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** Deletes the selected entity from the scene fixture. */
	public DeleteEntity(): void {
		this.StatusInternal(this._session.Delete());
		this.ShowEntityInternal();
		this.SyncHistoryInternal();
	}

	/** A script dropped on the graph or scene map adds its class when that class is a component. */
	public DropScript(path: string): void {
		const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
		const file = path.slice(cut + 1);
		const stem = file.replace(/\.(ts|cs)$/i, "");
		if (stem === file) {
			this.StatusInternal("That file is not a component script.");
			return;
		}
		this.AddToSelection(stem);
	}

	/** Replaces the engine/managed base catalog while preserving the project's last-good scripts. */
	public UseTypes(entries: readonly FProjectTypeBody[]): void {
		this._baseTypes = [...entries];
		this.RefreshTypesInternal();
	}

	/** Applies compiler-derived project scripts without rereading source files. */
	public UseProjectScriptCatalog(
		entries: readonly FScriptCatalogEntry[],
		managed: readonly FManagedComponentDeclaration[] = [],
	): void {
		this._projectScriptEntries = [...entries];
		this._managedProjectComponents = [...managed];
		this._projectScriptTypes = ProjectScriptTypeBodies(
			this._projectScriptEntries,
			this._managedProjectComponents,
			this._engineModules,
		);
		this.RefreshTypesInternal();
	}

	private RefreshTypesInternal(): void {
		this._types = [...this._baseTypes, ...this._projectScriptTypes];
		this._session.SetTypes(this._types);
		this.ShowEntityInternal();
	}

	/** Keep rejected component actions visible in the selected entity's Inspector. */
	private ComponentChangeInternal(message: string, success: string): void {
		this.StatusInternal(message);
		this.ShowEntityInternal(message === success ? "" : message);
		this.SyncHistoryInternal();
	}

	private ShowEntityInternal(notice = ""): void {
		this._mapInspectionRequest++;
		const { graph, preview, inspector } = BuildSceneWidgetProps(this._session, this._types);
		for (const [key, value] of Object.entries(graph)) this.ListInternal().SetProp(key, value);
		for (const name of ["SceneMap", "ViewportHost"]) {
			const widget = this.Widget<IEditorWidgetProps>(name);
			for (const [key, value] of Object.entries(preview)) widget.SetProp(key, value);
		}
		const pane = this.Widget<IEditorWidgetProps>("InspectorPane");
		pane.SetProp("mapPreview", "");
		pane.SetProp("notice", notice);
		for (const [key, value] of Object.entries(inspector)) pane.SetProp(key, value);
		if (this._previewRun.State === "open") this.UpdateLiveInspectorInternal(JSON.parse(inspector.rows) as FInspectorRow[]);
		pane.SetProp("models", JSON.stringify(this._content.filter((path) => /\.gltf$/i.test(path))));
		const browser = this.Widget<IEditorWidgetProps>("BrowserList");
		browser.SetProp("content", JSON.stringify(this._content));
		browser.SetProp("source", JSON.stringify(this._source));
		browser.SetProp("colors", JSON.stringify(this._folders.Rows()));
	}

	private UpdateLiveInspectorInternal(rows: readonly FInspectorRow[]): void {
		const address = this._liveScene.InspectorAddress(this._sceneDocuments.Current?.Text, this._session.Address()?.LocalId);
		this._liveInspector.Select(address ? rows.flatMap(row => row.LiveField
			? [{ ...address, ...row.LiveField, rowKey: row.Declared }] : []) : []);
	}

	/** Replaces the fixture file lists with a project on disk. An empty name is ignored. */
	public ShowProject(name: string, content: readonly string[], source: readonly string[], projectFile?: string, modules: FEditorProjectModules = {}): void {
		if (!name) return;
		this._projectKind = modules.Kind ?? "Game";
		this._mapPreviews.clear();
		this._pendingMapCapture = undefined;
		this._projectPlugins.ResetProject();
		this._browserMutationRevision++;
		this._folderColors.ResetProject();
		this._modelImports.Invalidate();
		this.InvalidateTextOpensInternal();
		this.Stop();
		this.InvalidateProjectModulesInternal();
		this._moduleRuleFiles = modules.ModuleRuleFiles ?? [];
		this._moduleSummary = modules.ModuleSummary;
		this._engineModules = modules.EngineModules ?? [];
		this._projectScriptEntries = [];
		this._managedProjectComponents = [];
		this.SetLightingAvailableInternal(modules.EngineModules?.includes("BakedLighting") ?? false);
		this._baseTypes = [];
		this._projectScriptTypes = [];
		this._types = [];
		this._session.SetTypes([]);
		this._projectFile = projectFile ?? "";
		this._projectPreview.SetProject(projectFile);
		const compileHost = (window as Window & {
			cse?: {
				projects?: IEditorCompileStatusHost & IEditorProjectLogHost
					& IEditorModuleReadinessHost & IEditorScriptCatalogHost;
			};
		}).cse;
		this._compileStatus.SetProject(projectFile, compileHost?.projects);
		this._projectLog.SetProject(projectFile, compileHost?.projects);
		this._moduleReadiness.SetProject(
			modules.Kind === "Program" ? undefined : projectFile,
			compileHost?.projects,
		);
		this._scriptCatalog.SetProject(projectFile, compileHost?.projects);
		this.SyncPlayInternal();
		this._content = [...content];
		this._source = [...source];
		this.ShowEntityInternal();
		this.StatusInternal(name);
	}

	/** Requests the game server for the current project from the desktop host. */
	public async PrepareGamePreview(signal?: AbortSignal): Promise<string> {
		if (this._projectKind !== "Game") {
			throw new Error("Game preview is not available for Program projects.");
		}
		const host = (window as Window & { cse?: { projects?: { PrepareGamePreview?: (file: string) => Promise<string>; }; }; }).cse;
		const url = await this._projectPreview.Prepare(host?.projects);
		if (this._moduleReadiness.NeedsRetry) {
			await this._moduleReadiness.Retry(signal);
		}
		await this._moduleReadiness.WaitUntilReady(signal);
		return url;
	}

	private ListInternal(): IEditorWidgetProps { return this.Widget<IEditorWidgetProps>("GraphList"); }

	/** The console tab lives under the scene, between Graph and Inspector. */
	public ToggleConsole(): void {
		this._console = !this._console;
		this.SetConsoleVisibleInternal(this._console);
		this.StatusInternal(this._console ? "Console shown" : "Console hidden");
		if (this._console) this.ScrollConsoleToLatestInternal();
	}

	private _moduleSummary: FProjectModuleSummary | undefined;
	private _moduleRuleFiles: readonly string[] = [];
	private _moduleProjectId = 0;
	private _moduleRefreshId = 0;

	private InvalidateProjectModulesInternal(): void {
		this._moduleProjectId++;
		this._moduleRefreshId++;
	}

	private async RefreshProjectModulesInternal(): Promise<void> {
		const file = this._projectPreview.File;
		if (!file) return;
		const id = ++this._moduleRefreshId;
		try {
			const host = (window as Window & { cse?: { projects?: IEditorScriptCatalogHost; }; }).cse;
			const response = await fetch(EditorTypeLibraryUrl(file, host?.projects), { cache: "no-store" });
			if (!response.ok) throw new Error("The project modules could not be read.");
			const modules = await response.json() as FEditorProjectModules & { ProjectFile?: string; Types?: FProjectTypeBody[]; };
			if (id !== this._moduleRefreshId || modules.ProjectFile !== file) return;
			this._moduleRuleFiles = modules.ModuleRuleFiles ?? [];
			this._moduleSummary = modules.ModuleSummary;
			this._engineModules = modules.EngineModules ?? [];
			const lighting = modules.EngineModules?.includes("BakedLighting") ?? false;
			if (lighting !== this._lightingAvailable) this.SetLightingAvailableInternal(lighting);
			else this.BuildMenuInternal(this.ThemeIndexInternal());
			if (modules.Types) this.UseTypes(modules.Types);
			this.UseProjectScriptCatalog(
				this._projectScriptEntries,
				this._managedProjectComponents,
			);
			if (modules.ComponentCatalogError) this.ReportComponentCatalogError(modules.ComponentCatalogError);
			else if (modules.ModuleRulesError) this.ReportModuleRulesError(modules.ModuleRulesError);
			else this.StatusInternal("Project modules updated.");
		} catch {
			if (id === this._moduleRefreshId) this.StatusInternal("Could not update project modules.");
		}
	}

	private ShowProjectModulesInternal(): void {
		const summary = this._moduleSummary;
		if (!summary) return;
		if (!this._console) this.ToggleConsole();
		this.StatusInternal("Project modules (Game Dev)");
		this.AppendConsoleInternal([
			`Required by the engine: ${summary.Required.join(", ") || "None"}`,
			`Direct dependencies: ${summary.Direct.join(", ") || "None"}`,
			`Transitive and plugin dependencies: ${summary.Indirect.join(", ") || "None"}`,
		].join("\n"));
		this.ScrollConsoleToLatestInternal();
	}

	private SelectProjectModulesInternal(): void {
		if (!this._moduleSummary || (this._toolDocument && !this._toolDocument.Closed)) return;
		const projectId = this._moduleProjectId;
		const name = "RuntimeModules";
		this.OpenToolDialogInternal("Select modules", name, "project:ModuleSelectionPanel", {}, 656);
		const tool = this._toolDocument!;
		let busy = false;
		tool.On(name, "busy", (value) => { busy = value === true; });
		tool.On(name, "saved", () => {
			if (projectId === this._moduleProjectId) void this.RefreshProjectModulesInternal();
		});
		tool.Events.On("closing", (event) => { if (busy) event.Cancel(); });
	}

	private ScrollConsoleToLatestInternal(): void {
		if (this._consoleScrollFrame !== undefined) return;
		this._consoleScrollFrame = requestAnimationFrame(() => {
			this._consoleScrollFrame = undefined;
			const output = document.querySelector<HTMLTextAreaElement>('[data-name="PageConsole"] textarea, textarea[data-name="PageConsole"]');
			if (this._console && output) output.scrollTop = output.scrollHeight;
		});
	}

	/** A hidden console keeps a button row and gives its share of the column to the scene and browser. */
	private SetConsoleVisibleInternal(visible: boolean): void {
		this.Widget<CSTextBoxController>("PageConsole").SetVisible(visible);
		this.Widget<CSButtonController>("ClearConsole").SetVisible(visible);
		this.Widget<CSButtonController>("CopyConsole").SetVisible(visible);
		this.Widget<CSTextBoxController>("ConsoleSearch").SetVisible(visible);
		this.Widget<CSTextBoxController>("ConsoleSeverity").SetVisible(visible);
		this.Widget<CSTextBoxController>("ConsoleCategory").SetVisible(visible);
		document.documentElement.classList.toggle("editor-console-collapsed", !visible);
		const split = this.Widget<CSSplitController>("CenterSplit");
		const weights = [...split.Weights];
		const consoleWeight = weights[2] ?? 0;
		if (visible) {
			if (consoleWeight <= 0) weights[2] = this._consoleWeight;
		} else if (consoleWeight > 0) {
			this._consoleWeight = consoleWeight;
			weights[2] = 0;
		} else return;
		split.SetWeights(weights);
	}

	/** Stores the current dock under the next Layout name and checks it in View. */
	public SaveLayout(): void {
		const layouts = this.LayoutsInternal();
		const preset = this.CaptureInternal(`Layout ${layouts.length + 1}`);
		layouts.push(preset);
		this.Settings.Set("Editor.Layouts", layouts as unknown as FJsonValue);
		this._layout = preset.Name;
		this.Settings.Set("Editor.Layout", preset.Name);
		this.BuildMenuInternal(this.ThemeIndexInternal());
		this.StatusInternal(`${preset.Name} saved`);
	}

	/** Restores Default or a saved layout. An unknown name leaves the dock alone. */
	public ApplyLayout(name: string): void {
		const preset = name === "Default" ? this._default : this.LayoutsInternal().find((entry) => entry.Name === name);
		if (!preset) return;
		const dock = PlanDockLayout(preset, this._default, Splits, Panels);
		for (const { Id, Weights } of dock.Splits) this.Widget<CSSplitController>(Id).SetWeights(Weights);
		for (const { Id, Visible } of dock.Panels) {
			const panel = this.Widget<CSWindowController>(Id);
			if (Visible) panel.Reopen();
			else panel.SetVisible(false);
		}
		this._console = preset.Console;
		this.SetConsoleVisibleInternal(preset.Console);
		this._layout = preset.Name;
		this.Settings.Set("Editor.Layout", preset.Name);
		this.BuildMenuInternal(this.ThemeIndexInternal());
		for (const panel of Panels) {
			const window = this.Widget<CSWindowController>(panel);
			this.Menu.Find(`panel-${panel}`)!.Checked = window.Visible && !window.Closed;
		}
		this.StatusInternal(`${preset.Name} applied`);
	}

	private CaptureInternal(name: string): FLayoutPreset {
		return CaptureDockLayout(
			name,
			Splits.map((Id) => ({ Id, Weights: this.Widget<CSSplitController>(Id).Weights })),
			Panels.map((Id) => {
				const panel = this.Widget<CSWindowController>(Id);
				return { Id, Visible: panel.Visible && !panel.Closed };
			}),
			this._console,
		);
	}

	private LayoutsInternal(): FLayoutPreset[] {
		return ReadLayoutPresets(this.Settings.Get("Editor.Layouts", [] as FJsonValue[]));
	}

	private ThemeIndexInternal(): number {
		return ToolThemeIndex(this.Settings.Get("Editor.Theme", Themes[BabylonDark]!.Label), BabylonDark);
	}

	private TogglePanelInternal(name: string): void {
		const window = this.Widget<CSWindowController>(name);
		if (window.Closed) window.Reopen();
		else window.SetVisible(!window.Visible);
		this.SyncPanelInternal(name);
	}

	private SyncPanelInternal(name: string): void {
		const window = this.Widget<CSWindowController>(name);
		const visible = window.Visible && !window.Closed;
		const item = this.Menu.Find(`panel-${name}`)!;
		item.Checked = visible;
		this.StatusInternal(visible ? `${window.Title} shown` : `${window.Title} hidden`);
	}

	private CodeInternal(): IEditorCodeSurface { return this.Widget<IEditorCodeSurface>("CodeSurface"); }

	private StatusInternal(text: string): void {
		this.Widget<CSStatusBarController>("Status").SetText(0, text);
		this.AppendConsoleInternal(text);
	}

	/** Keeps the build diagnostics available after later editor status updates. */
	public ReportModuleRulesError(details: string): void {
		this.StatusInternal("Check the module rules. Open Console for details.");
		this.AppendConsoleInternal(details);
	}

	public ReportComponentCatalogError(details: string): void {
		this.UseTypes([]);
		this.StatusInternal("Component catalog unavailable. Open Console for details.");
		this.AppendConsoleInternal(details);
	}

	private AppendConsoleInternal(text: string, record?: FEditorProjectLogRecord): void {
		if (!text) return;
		RememberConsoleLine(this._consoleLines, text, undefined, record);
		this.RenderConsoleInternal();
	}

	private ConsoleFilterInternal() {
		return { search: this._consoleSearch, severity: this._consoleSeverity, category: this._consoleCategory };
	}

	private RenderConsoleInternal(): void {
		this.Widget<CSTextBoxController>("PageConsole").SetValue(FilterConsoleLines(this._consoleLines.map(ConsoleGroupLine), this.ConsoleFilterInternal()));
	}
}

/** @deprecated Use CSEditorForm. */
export { CSEditorForm as EditorForm };
