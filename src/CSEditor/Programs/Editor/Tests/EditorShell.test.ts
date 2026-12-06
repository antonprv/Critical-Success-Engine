import { PatchMapSceneSource, ReadMapSceneSource } from "../../../Modules/SceneEdit/Source/MapSceneSource";
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadSceneSource, PatchSceneSource } from "../../../Modules/SceneEdit/Source/SceneSource";
import type { FSceneFile } from "../../../Modules/SceneEdit/Source/SceneDocument";
import type { FJsonValue, IStorageBackend } from "@cse/core/Engine/Storage/SettingsStorage";
import { Application, BrowserNative, ProgramLook, StartProgram } from "@cse/program";
import type { ButtonController, CheckBoxController, MenuController, ProjectComponentController, SplitController, SpinnerController, StatusBarController, CSUiDocument, UiManifest, WindowController } from "@cse/ui";
import { MessageBoxResult, EWinKit, GetQuasarServices } from "@cse/ui";
import CodeHost from "../UIComponents/CodeHost.vue";
import CodeSurface from "../UIComponents/CodeSurface.vue";
import DesignerHost from "../UIComponents/DesignerHost.vue";
import GraphList from "../UIComponents/GraphList.vue";
import InspectorPane from "../UIComponents/InspectorPane.vue";
import BrowserList from "../UIComponents/BrowserList.vue";
import DesignPreview from "../UIComponents/DesignPreview.vue";
import PluginSurface from "../UIComponents/PluginSurface.vue";
import SceneMap from "../UIComponents/SceneMap.vue";
import ViewportHost from "../UIComponents/ViewportHost.vue";
import GameHost from "../UIComponents/GameHost.vue";
import PreferencesTabs from "../UIComponents/PreferencesTabs.vue";
import InputMapsPanel from "../UIComponents/InputMapsPanel.vue";
import KeymapPanel from "../UIComponents/KeymapPanel.vue";
import ModuleSelectionPanel from "../UIComponents/ModuleSelectionPanel.vue";
import ProjectPluginsPanel from "../UIComponents/ProjectPluginsPanel.vue";
import { ActiveEditor, BrowserTabs, CraftDark, EditorForm, Themes, WorkTabs } from "../Source/EditorForm";
import { main as StartEditor } from "../Source/Program";
import { HelloPlugin } from "../../../Plugins/Hello/Source/HelloPlugin";

const bakeRunner = vi.hoisted(() => ({ Override: undefined as ((path: string, signal: AbortSignal, mode?: string) => Promise<void>) | undefined }));
vi.mock("../Source/RunEditorProbeBake.ts", () => ({
	RunEditorProbeBake: async (...args: Parameters<typeof import("../Source/RunEditorProbeBake")["RunEditorProbeBake"]>) => {
		if (bakeRunner.Override) return bakeRunner.Override(...args);
		const real = await vi.importActual<typeof import("../Source/RunEditorProbeBake")>("../Source/RunEditorProbeBake.ts");
		return real.RunEditorProbeBake(...args);
	},
}));

const Content = join(import.meta.dirname, "../Content/UI");
const Manifest = JSON.parse(readFileSync(join(Content, "Ui.manifest.json"), "utf8")) as UiManifest;
const Documents = Object.fromEntries(Manifest.Documents.map((entry) => [entry.Path, readFileSync(join(Content, entry.Path), "utf8")]));

class KeepingBackend implements IStorageBackend {
	public readonly Name = "Memory";
	public constructor(private readonly _kept: Record<string, FJsonValue>) {}
	public async Load(): Promise<Record<string, FJsonValue>> { return { ...this._kept }; }
	public async Write(key: string, value: FJsonValue): Promise<void> { this._kept[key] = value; }
	public async Remove(key: string): Promise<void> { delete this._kept[key]; }
}

async function Open(backend: KeepingBackend, main = async () => { await Application.Run(EditorForm, "EditorShell"); }) {
	const mount = document.createElement("div");
	document.body.append(mount);
	const app = await StartProgram(mount, {
		Name: "Editor", Manifest, Documents, Native: new BrowserNative(), Storage: backend,
		Components: {
			"CodeSurface.vue": { default: CodeSurface },
			"CodeHost.vue": { default: CodeHost },
			"DesignerHost.vue": { default: DesignerHost },
			"GraphList.vue": { default: GraphList },
			"InspectorPane.vue": { default: InspectorPane },
			"BrowserList.vue": { default: BrowserList },
			"DesignPreview.vue": { default: DesignPreview },
			"PluginSurface.vue": { default: PluginSurface },
			"SceneMap.vue": { default: SceneMap },
			"ViewportHost.vue": { default: ViewportHost },
			"GameHost.vue": { default: GameHost },
			"PreferencesTabs.vue": { default: PreferencesTabs },
			"InputMapsPanel.vue": { default: InputMapsPanel },
			"KeymapPanel.vue": { default: KeymapPanel },
			"ModuleSelectionPanel.vue": { default: ModuleSelectionPanel },
			"ProjectPluginsPanel.vue": { default: ProjectPluginsPanel },
		},
		Main: main,
	});
	await flushPromises();
	return { form: ActiveEditor!, doc: Application.Host.Manager.Get("EditorShell")!, unmount: () => app.unmount() };
}

const Status = (doc: CSUiDocument) => doc.Controller<StatusBarController>("Status").Panels[0]!.Text;
const Click = (doc: CSUiDocument, id: string) => doc.Controller<MenuController>("Menu").Invoke(id);

async function TogglePalette(form: EditorForm, id: string): Promise<void> {
	const preferences = form.OpenPreferences("Editor");
	preferences.Document.Controller<CheckBoxController>(`Palette${id}`).Toggle();
	await preferences.Save();
	preferences.Document.Close();
}

describe("editor shell", () => {
	it("refreshes saved module rules only for the project still open", async () => {
		const project = "C:/Moon/Moon.cseproject";
		const summary = { Required: [], Direct: ["Physics"], Indirect: [] };
		const selected = { Path: "Source/Moon.rules", Expected: "old", Choices: [
			{ Name: "Physics", Direct: false, Required: false },
		] };
		let complete!: (response: Response) => void;
		const refresh = vi.fn(async () => new Promise<Response>((resolve) => { complete = resolve; }));
		vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/cse-types.json") return refresh();
			if (url.startsWith("/cse-module-selection")) {
				if (init?.method === "POST") return Response.json({});
				return Response.json({ Modules: ["Moon"], Active: "Moon", Selection: selected });
			}
			return new Response(null, { status: 404 });
		}));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], project, { ModuleSummary: summary });
			Click(first.doc, "select-modules");
			await flushPromises();
			const panel = document.querySelector('[aria-label="Runtime modules"]')!;
			for (const changeProject of [false, true]) {
				panel.querySelector<HTMLElement>('[role="checkbox"][aria-label="Physics"]')!.click();
				await flushPromises();
				panel.querySelector<HTMLButtonElement>("button")!.click();
				await flushPromises();
				expect(refresh).toHaveBeenCalledTimes(changeProject ? 2 : 1);
				if (changeProject) first.form.ShowProject("Sun", [], [], "C:/Sun/Sun.cseproject");
				complete(Response.json({ ProjectFile: project, ModuleSummary: summary }));
				await flushPromises();
				expect(Status(first.doc)).toBe(changeProject ? "Sun" : "Project modules updated.");
			}
			first.doc.Dialogs!.Open.at(-1)!.Document!.Close();
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("ignores a module write completed after switching projects and skips refresh without a descriptor", async () => {
		const rule = "Source/Moon.rules";
		const summary = { Required: [], Direct: [], Indirect: [] };
		let finish!: (response: Response) => void;
		const write = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
		const refresh = vi.fn(async () => Response.json({ ProjectFile: "C:/Sun/Sun.cseproject", ModuleSummary: summary }));
		vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
			if (url === "/cse-types.json") return refresh();
			if (url.startsWith("/cse-module-selection")) {
				if (options?.method === "POST") return write();
				return Response.json({ Modules: ["Moon"], Active: "Moon", Selection: {
					Path: rule, Expected: "old", Choices: [{ Name: "Physics", Direct: false, Required: false }],
				} });
			}
			return new Response(null, { status: 404 });
		}));
		const first = await Open(new KeepingBackend({}));
		try {
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			first.form.ShowProject("Moon", [], [], undefined, { ModuleRuleFiles: [rule] });
			code.Events.Emit("saved", rule);
			await flushPromises();
			expect(refresh).not.toHaveBeenCalled();
			expect(Status(first.doc)).toBe("Moon");

			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject", { ModuleSummary: summary });
			Click(first.doc, "select-modules");
			await flushPromises();
			const panel = document.querySelector('[aria-label="Runtime modules"]')!;
			panel.querySelector<HTMLElement>('[role="checkbox"][aria-label="Physics"]')!.click();
			await flushPromises();
			panel.querySelector<HTMLButtonElement>("button")!.click();
			await flushPromises();
			expect(write).toHaveBeenCalledOnce();
			first.form.ShowProject("Sun", [], [], "C:/Sun/Sun.cseproject", { ModuleSummary: summary });
			finish(Response.json({}));
			await flushPromises();
			expect(refresh).not.toHaveBeenCalled();
			expect(Status(first.doc)).toBe("Sun");
			expect(first.doc.Dialogs!.Open.at(-1)!.Document!.Close()).toBe(true);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("gates module commands on the current summary and keeps one tool modal", async () => {
		const load = vi.fn(async () => Response.json({ Modules: ["Moon"], Active: "Moon" }));
		vi.stubGlobal("fetch", vi.fn(async (url: string) =>
			url === "/cse-module-selection" ? load() : new Response(null, { status: 404 })));
		const first = await Open(new KeepingBackend({ "Editor.Workspace.Code": false }));
		try {
			const menu = first.doc.Controller<MenuController>("Menu");
			const dialogs = first.doc.Dialogs!;
			const project = "C:/Moon/Moon.cseproject";
			const summary = { Required: [], Direct: [], Indirect: [] };
			first.form.ShowProject("Moon", [], [], project, { ModuleSummary: summary });
			const oldSummary = menu.Find("project-modules")!;
			const oldSelector = menu.Find("select-modules")!;
			expect(oldSummary.Disabled).toBe(false);
			expect(oldSelector.Disabled).toBe(false);

			first.form.ClearProject();
			expect(menu.Find("project-modules")?.Disabled).toBe(true);
			expect(menu.Find("select-modules")?.Disabled).toBe(true);
			menu.Invoke("project-modules");
			menu.Invoke("select-modules");
			const status = Status(first.doc);
			menu.Events.Emit("invoke", oldSummary);
			menu.Events.Emit("invoke", oldSelector);
			expect(Status(first.doc)).toBe(status);
			expect(dialogs.Open).toHaveLength(0);
			expect(load).not.toHaveBeenCalled();

			first.form.ShowProject("Moon", [], [], project, { ModuleSummary: summary });
			first.form.OpenTool("code");
			const code = dialogs.Open.at(-1)!.Document!;
			menu.Invoke("select-modules");
			await flushPromises();
			expect(dialogs.Open.map((entry) => entry.Document)).toEqual([code]);
			expect(load).not.toHaveBeenCalled();
			expect(code.Close()).toBe(true);

			menu.Invoke("select-modules");
			await flushPromises();
			const selector = dialogs.Open.at(-1)!.Document!;
			expect(selector.Controller("RuntimeModules")).toBeDefined();
			expect(load).toHaveBeenCalledOnce();
			menu.Invoke("select-modules");
			first.form.OpenTool("code");
			await flushPromises();
			expect(dialogs.Open.map((entry) => entry.Document)).toEqual([selector]);
			expect(load).toHaveBeenCalledOnce();
			expect(selector.Close()).toBe(true);
			expect(dialogs.Open).toHaveLength(0);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps the module selector open through writes and protects a conflicted draft", async () => {
		const project = "C:/Moon/Moon.cseproject";
		const path = "Source/Moon.rules";
		const selection = (direct: boolean, expected: string) => Response.json({
			Modules: ["Moon"], Active: "Moon",
			Selection: { Path: path, Expected: expected, Choices: [{ Name: "Physics", Direct: direct, Required: false }] },
		});
		let finishWrite!: (response: Response) => void;
		let finishReload!: (response: Response) => void;
		const write = vi.fn((_body: string) => new Promise<Response>((resolve) => { finishWrite = resolve; }));
		const reload = vi.fn(() => new Promise<Response>((resolve) => { finishReload = resolve; }));
		const refresh = vi.fn(async () => Response.json({ ProjectFile: project }));
		vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
			if (url === "/cse-types.json") return refresh();
			if (url === "/cse-module-selection?module=Moon") return reload();
			if (url === "/cse-module-selection") {
				if (options?.method === "POST") return write(String(options.body));
				return selection(false, "old");
			}
			return new Response(null, { status: 404 });
		}));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], project, {
				ModuleSummary: { Required: [], Direct: [], Indirect: [] },
			});
			Click(first.doc, "select-modules");
			await flushPromises();
			const dialogs = first.doc.Dialogs!;
			const dialog = dialogs.Open.at(-1)!.Document!;
			const panel = document.querySelector('[aria-label="Runtime modules"]')!;
			const checkbox = panel.querySelector<HTMLElement>('[role="checkbox"][aria-label="Physics"]')!;
			const save = panel.querySelector<HTMLButtonElement>("button")!;
			checkbox.click();
			await flushPromises();
			save.click();
			await flushPromises();
			expect(write).toHaveBeenCalledTimes(1);
			expect(JSON.parse(write.mock.calls[0]![0])).toEqual({
				Module: "Moon", Path: path, Expected: "old", Selected: ["Physics"],
			});
			expect(panel.getAttribute("aria-busy")).toBe("true");
			expect(dialog.Close()).toBe(false);
			expect(dialogs.Open.at(-1)!.Document).toBe(dialog);

			finishWrite(Response.json({ Error: "Rules changed on disk." }, { status: 409 }));
			await flushPromises();
			expect(refresh).not.toHaveBeenCalled();
			expect(panel.querySelector('[role="status"]')?.textContent).toBe("Rules changed on disk.");
			expect(checkbox.getAttribute("aria-checked")).toBe("true");
			expect(dialog.Close()).toBe(false);
			dialogs.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.No);
			await flushPromises();
			expect(dialog.Closed).toBe(false);

			save.click();
			await flushPromises();
			expect(write).toHaveBeenCalledTimes(2);
			expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
			finishWrite(Response.json({}));
			await flushPromises();
			expect(refresh).toHaveBeenCalledTimes(1);
			expect(reload).toHaveBeenCalledTimes(1);
			expect(dialog.Close()).toBe(false);
			finishReload(selection(true, "new"));
			await flushPromises();
			expect(panel.querySelector('[role="status"]')?.textContent).toBe("Module rules saved. Rebuild the game to apply them.");
			expect(dialog.Close()).toBe(true);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("refreshes modules after a rules source save and keeps the latest diagnostics", async () => {
		const project = "C:/Moon/Moon.cseproject";
		const rule = "Source/Moon.rules";
		let complete!: (response: Response) => void;
		const fetchTypes = vi.fn(() => new Promise<Response>((resolve) => { complete = resolve; }));
		const first = await Open(new KeepingBackend({}));
		vi.stubGlobal("fetch", fetchTypes);
		try {
			first.form.ShowProject("Moon", [], [], project, { ModuleRuleFiles: [rule] });
			const editor = first.doc.Controller<{ Events: { Emit(name: string, value: unknown): void; }; }>("CodeHost");
			const menu = first.doc.Controller<MenuController>("Menu");
			editor.Events.Emit("saved", undefined);
			editor.Events.Emit("saved", "Source/Other.ts");
			expect(fetchTypes).not.toHaveBeenCalled();

			editor.Events.Emit("saved", rule);
			expect(fetchTypes).toHaveBeenLastCalledWith("/cse-types.json", { cache: "no-store" });
			complete(Response.json({ ProjectFile: "C:/Other/Other.cseproject", EngineModules: ["BakedLighting"] }));
			await flushPromises();
			expect(Status(first.doc)).toBe("Moon");
			expect(menu.Find("bake-lighting")).toBeUndefined();

			editor.Events.Emit("saved", rule);
			complete(new Response(null, { status: 503 }));
			await flushPromises();
			expect(Status(first.doc)).toBe("Could not update project modules.");

			editor.Events.Emit("saved", rule);
			const finishObsolete = complete;
			editor.Events.Emit("saved", rule);
			complete(Response.json({
				ProjectFile: project,
				EngineModules: ["BakedLighting"],
				Types: [{ Name: "RuntimeComponent", Language: "ts", Text: "class RuntimeComponent extends Component {}" }],
				ModuleRulesError: "Unknown module dependency.",
				ModuleRuleFiles: [rule],
			}));
			await flushPromises();
			expect(menu.Find("bake-lighting")).toBeDefined();
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["catalog"]).toContain("RuntimeComponent");
			expect(Status(first.doc)).toBe("Check the module rules. Open Console for details.");
			expect(first.doc.Controller<{ Value: string; }>("PageConsole").Value).toContain("Unknown module dependency.");
			finishObsolete(new Response(null, { status: 503 }));
			await flushPromises();
			expect(Status(first.doc)).toBe("Check the module rules. Open Console for details.");

			editor.Events.Emit("saved", rule);
			expect(fetchTypes).toHaveBeenCalledTimes(5);
			complete(Response.json({
				ProjectFile: project, ModuleRuleFiles: [rule], Types: [], ComponentCatalogError: "Unsupported map component registration.",
			}));
			await flushPromises();
			expect(Status(first.doc)).toBe("Component catalog unavailable. Open Console for details.");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["catalog"]).toBe("[]");
			expect(first.doc.Controller<{ Value: string; }>("PageConsole").Value).toContain("Unsupported map component registration.");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("routes manual and continuous lighting commands and aborts their pending settings reads", async () => {
		const path = "Content/Lighting/Hall.csebake";
		const endpoint = `/cse-text?path=${encodeURIComponent(path)}`;
		const reads: AbortSignal[] = [];
		const fetchText = vi.fn(async (url: string, options?: RequestInit) => {
			if (url !== endpoint) return new Response(null, { status: 404 });
			if (!options?.signal) return new Response("{}");
			const signal = options.signal;
			reads.push(signal);
			return new Promise<Response>((_resolve, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason), { once: true });
			});
		});
		const write = vi.fn(async (_continuous: boolean) => {});
		vi.doMock("three/webgpu", () => ({}));
		vi.doMock("../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts", () => ({}));
		vi.stubGlobal("cse", { lightingBake: { Read: async () => false, Write: write } });
		vi.stubGlobal("fetch", fetchText);
		const first = await Open(new KeepingBackend({}));
		try {
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(menu.Find("bake-lighting")).toBeUndefined();
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			expect(menu.Find("bake-lighting")?.Disabled).toBe(true);
			const statusWithoutSettings = Status(first.doc);
			menu.Events.Emit("invoke", menu.Find("bake-lighting")!);
			await flushPromises();
			expect(reads).toHaveLength(0);
			expect(Status(first.doc)).toBe(statusWithoutSettings);
			await first.form.OpenPath(path);
			expect(menu.Find("bake-lighting")?.Disabled).toBe(false);
			const manualCommand = menu.Find("bake-lighting")!;
			const continuousCommand = menu.Find("continuous-lighting")!;
			Click(first.doc, "bake-lighting");
			Click(first.doc, "bake-lighting");
			menu.Events.Emit("invoke", manualCommand);
			expect(Status(first.doc)).toBe("Baking lighting from saved settings...");
			expect(menu.Find("bake-lighting")?.Disabled).toBe(true);
			await vi.waitFor(() => expect(reads).toHaveLength(1), { timeout: 4000 });
			expect(fetchText).toHaveBeenLastCalledWith(endpoint, { signal: reads[0] });
			expect(menu.Find("cancel-lighting")?.Disabled).toBe(false);
			Click(first.doc, "cancel-lighting");
			await flushPromises();
			expect(reads[0]!.aborted).toBe(true);
			expect(Status(first.doc)).toBe("Lighting bake cancelled.");
			expect(menu.Find("cancel-lighting")?.Disabled).toBe(true);
			expect(menu.Find("bake-lighting")?.Disabled).toBe(false);

			fetchText.mockResolvedValueOnce(new Response(null, { status: 503 }));
			Click(first.doc, "bake-lighting");
			await vi.waitFor(() => expect(Status(first.doc)).toBe("Could not open bake settings."));
			Click(first.doc, "continuous-lighting");
			expect(write).toHaveBeenCalledWith(true);
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			const viewport = first.doc.Controller<{ Events: { Emit(name: string, value: boolean): void; }; }>("ViewportHost");
			viewport.Events.Emit("interaction", true);
			code.Events.Emit("saved", path);
			await flushPromises();
			expect(reads).toHaveLength(1);
			viewport.Events.Emit("interaction", false);
			await vi.waitFor(() => expect(reads).toHaveLength(2));
			expect(menu.Find("bake-lighting")?.Disabled).toBe(true);
			expect(menu.Find("cancel-lighting")?.Disabled).toBe(true);
			const statusDuringBackgroundBake = Status(first.doc);
			menu.Events.Emit("invoke", manualCommand);
			await flushPromises();
			expect(reads).toHaveLength(2);
			expect(Status(first.doc)).toBe(statusDuringBackgroundBake);
			viewport.Events.Emit("interaction", true);
			await flushPromises();
			expect(reads[1]!.aborted).toBe(true);
			expect(reads).toHaveLength(2);
			fetchText.mockResolvedValueOnce(new Response(null, { status: 503 }));
			viewport.Events.Emit("interaction", false);
			await vi.waitFor(() => expect(Status(first.doc)).toBe("Could not open bake settings."));
			code.Events.Emit("saved", path);
			await vi.waitFor(() => expect(reads).toHaveLength(3));
			first.form.ClearProject();
			await flushPromises();
			expect(reads[2]!.aborted).toBe(true);
			expect(menu.Find("bake-lighting")).toBeUndefined();
			menu.Events.Emit("invoke", manualCommand);
			menu.Events.Emit("invoke", continuousCommand);
			await flushPromises();
			expect(reads).toHaveLength(3);
			expect(write).toHaveBeenCalledTimes(1);
			expect(Status(first.doc)).toBe("Open a project to begin.");
		} finally {
			first.form.ClearProject();
			await flushPromises();
			first.unmount();
			vi.unstubAllGlobals();
			vi.doUnmock("three/webgpu");
			vi.doUnmock("../../../../CSEngine/Modules/Editor/LightBaker/Source/RenderMapProbeBake.ts");
		}
	});

	it("publishes lighting completion only for an uncancelled bake and persists the browser mode", async () => {
		const path = "Content/Lighting/Hall.csebake";
		const preference = "cse-editor-continuous-lighting";
		const saved = localStorage.getItem(preference);
		localStorage.setItem(preference, "false");
		vi.stubGlobal("cse", undefined);
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
		let finish!: () => void;
		const run = vi.fn((_path: string, _signal: AbortSignal, _mode?: string) => new Promise<void>((resolve) => { finish = resolve; }));
		bakeRunner.Override = run;
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			await first.form.OpenPath(path);
			const menu = first.doc.Controller<MenuController>("Menu");
			Click(first.doc, "bake-lighting");
			await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
			expect(run.mock.calls[0]).toEqual([path, expect.any(AbortSignal)]);
			finish();
			await flushPromises();
			expect(Status(first.doc)).toBe("Lighting baked.");
			expect(menu.Find("bake-lighting")?.Disabled).toBe(false);

			Click(first.doc, "bake-lighting");
			await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
			Click(first.doc, "cancel-lighting");
			expect(run.mock.calls[1]![1].aborted).toBe(true);
			finish();
			await flushPromises();
			expect(Status(first.doc)).toBe("Lighting bake cancelled.");

			Click(first.doc, "continuous-lighting");
			expect(localStorage.getItem(preference)).toBe("true");
			expect(menu.Find("continuous-lighting")?.Checked).toBe(true);
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			code.Events.Emit("saved", path);
			await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
			expect(run.mock.calls[2]).toEqual([path, expect.any(AbortSignal), "continuous"]);
			finish();
			await flushPromises();
			expect(Status(first.doc)).toBe("Lighting baked.");
			code.Events.Emit("saved", path);
			await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(4));
			Click(first.doc, "continuous-lighting");
			expect(localStorage.getItem(preference)).toBe("false");
			expect(run.mock.calls[3]![1].aborted).toBe(true);
			finish();
			await flushPromises();
			expect(Status(first.doc)).toBe("Manual lighting bake enabled.");
		} finally {
			first.form.ClearProject();
			finish?.();
			await flushPromises();
			first.unmount();
			bakeRunner.Override = undefined;
			vi.unstubAllGlobals();
			if (saved === null) localStorage.removeItem(preference);
			else localStorage.setItem(preference, saved);
		}
	});

	it.each(["project switch", "document disposal"])("ignores retired manual lighting completion after %s", async (transition) => {
		const original = "Content/Lighting/Hall.csebake";
		const replacement = "Content/Lighting/Yard.csebake";
		const lighting = { EngineModules: ["BakedLighting"] };
		let finish!: () => void;
		const run = vi.fn((_path: string, _signal: AbortSignal) => new Promise<void>((resolve) => { finish = resolve; }));
		bakeRunner.Override = run;
		vi.stubGlobal("cse", { lightingBake: { Read: async () => false, Write: vi.fn() } });
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", lighting);
			await first.form.OpenPath(original);
			Click(first.doc, "bake-lighting");
			await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
			const menu = first.doc.Controller<MenuController>("Menu");
			const status = first.doc.Controller<StatusBarController>("Status").Panels[0]!;
			if (transition === "project switch") {
				first.form.ShowProject("Yard", [], [], "C:/Yard/Yard.cseproject", lighting);
				await first.form.OpenPath(replacement);
				expect(menu.Find("bake-lighting")?.Disabled).toBe(true);
				Click(first.doc, "bake-lighting");
			} else {
				first.doc.Dispose();
				await flushPromises();
			}
			const currentStatus = status.Text;
			const firstMenuItem = menu.Items[0];
			expect(run.mock.calls[0]![1].aborted).toBe(true);
			finish();
			await flushPromises();
			expect(status.Text).toBe(currentStatus);
			expect(run).toHaveBeenCalledOnce();
			if (transition === "project switch") {
				expect(menu.Find("bake-lighting")?.Disabled).toBe(false);
				Click(first.doc, "bake-lighting");
				await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
				expect(run.mock.calls[1]![0]).toBe(replacement);
				finish();
				await flushPromises();
				expect(status.Text).toBe("Lighting baked.");
			} else expect(menu.Items[0]).toBe(firstMenuItem);
		} finally {
			finish?.();
			await flushPromises();
			first.unmount();
			bakeRunner.Override = undefined;
			vi.unstubAllGlobals();
		}
	});

	it("settles a continuous lighting bake without updating the disposed editor", async () => {
		const path = "Content/Lighting/Hall.csebake";
		let fail!: (error: Error) => void;
		const run = vi.fn((_path: string, _signal: AbortSignal) => new Promise<void>((_resolve, reject) => { fail = reject; }));
		bakeRunner.Override = run;
		vi.stubGlobal("cse", { lightingBake: { Read: async () => true, Write: vi.fn() } });
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			code.Events.Emit("saved", path);
			await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
			code.Events.Emit("saved", "Content/Lighting/Yard.csebake");
			const menu = first.doc.Controller<MenuController>("Menu");
			const status = first.doc.Controller<StatusBarController>("Status").Panels[0]!;
			expect(run.mock.calls[0]![1].aborted).toBe(false);
			first.doc.Dispose();
			await flushPromises();
			expect(run.mock.calls[0]![1].aborted).toBe(true);
			const disposedStatus = status.Text;
			const disposedMenu = menu.Items[0];
			fail(new Error("Background capture failed during shutdown"));
			await flushPromises();
			expect(run).toHaveBeenCalledOnce();
			expect(status.Text).toBe(disposedStatus);
			expect(menu.Items[0]).toBe(disposedMenu);
		} finally {
			first.unmount();
			fail?.(new Error("Test cleanup"));
			await flushPromises();
			bakeRunner.Override = undefined;
			vi.unstubAllGlobals();
		}
	});

	it.each(["manual", "continuous"])("reports unknown %s lighting failures and allows retry", async (mode) => {
		const path = "Content/Lighting/Hall.csebake";
		const run = vi.fn<(path: string, signal: AbortSignal, mode?: string) => Promise<void>>()
			.mockRejectedValueOnce("Unexpected capture failure")
			.mockResolvedValueOnce(undefined);
		bakeRunner.Override = run;
		vi.stubGlobal("cse", { lightingBake: { Read: async () => mode === "continuous", Write: vi.fn() } });
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			await first.form.OpenPath(path);
			const menu = first.doc.Controller<MenuController>("Menu");
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			const start = mode === "manual" ? () => menu.Invoke("bake-lighting") : () => code.Events.Emit("saved", path);
			start();
			await vi.waitFor(() => expect(Status(first.doc)).toBe("Lighting bake failed."));
			expect(menu.Find("bake-lighting")?.Disabled).toBe(false);
			expect(menu.Find("cancel-lighting")?.Disabled).toBe(true);
			start();
			await vi.waitFor(() => expect(Status(first.doc)).toBe("Lighting baked."));
			expect(run).toHaveBeenCalledTimes(2);
			const invocation = mode === "manual" ? [path, expect.any(AbortSignal)] : [path, expect.any(AbortSignal), "continuous"];
			expect(run.mock.calls).toEqual([invocation, invocation]);
			expect(menu.Find("bake-lighting")?.Disabled).toBe(false);
		} finally {
			first.unmount();
			bakeRunner.Override = undefined;
			vi.unstubAllGlobals();
		}
	});

	it("starts queued continuous lighting after the desktop preference arrives for an open project", async () => {
		const path = "Content/Lighting/Hall.csebake";
		let finishRead!: (continuous: boolean) => void;
		const read = vi.fn(() => new Promise<boolean>((resolve) => { finishRead = resolve; }));
		const write = vi.fn(async () => {});
		const run = vi.fn<(path: string, signal: AbortSignal, mode?: string) => Promise<void>>().mockResolvedValue(undefined);
		bakeRunner.Override = run;
		vi.stubGlobal("cse", { lightingBake: { Read: read, Write: write } });
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
		const first = await Open(new KeepingBackend({}));
		try {
			expect(read).toHaveBeenCalledOnce();
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			await first.form.OpenPath(path);
			const menu = first.doc.Controller<MenuController>("Menu");
			const code = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			expect(menu.Find("continuous-lighting")?.Checked).toBe(false);
			code.Events.Emit("saved", path);
			await flushPromises();
			expect(run).not.toHaveBeenCalled();

			finishRead(true);
			await vi.waitFor(() => expect(Status(first.doc)).toBe("Lighting baked."));
			expect(run.mock.calls).toEqual([[path, expect.any(AbortSignal), "continuous"]]);
			expect(menu.Find("continuous-lighting")?.Checked).toBe(true);
			expect(menu.Find("cancel-lighting")?.Disabled).toBe(true);
			expect(write).not.toHaveBeenCalled();
		} finally {
			first.unmount();
			finishRead(false);
			await flushPromises();
			bakeRunner.Override = undefined;
			vi.unstubAllGlobals();
		}
	});

	it("keeps the latest lighting preference feedback when startup loading fails late", async () => {
		let rejectRead!: (error: Error) => void;
		const read = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectRead = reject; }));
		const write = vi.fn(async (_continuous: boolean) => { throw new Error("Write failed"); });
		vi.stubGlobal("cse", { lightingBake: { Read: read, Write: write } });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			Click(first.doc, "continuous-lighting");
			await flushPromises();
			expect(write).toHaveBeenCalledWith(true);
			expect(Status(first.doc)).toBe("Could not save the lighting bake preference.");
			rejectRead(new Error("Startup read failed"));
			await flushPromises();
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(menu.Find("continuous-lighting")?.Checked).toBe(true);
			expect(Status(first.doc)).toBe("Could not save the lighting bake preference.");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps the latest lighting mode when startup and an older save finish late", async () => {
		let finishRead!: (continuous: boolean) => void;
		let rejectOldWrite!: (error: Error) => void;
		const read = vi.fn(() => new Promise<boolean>((resolve) => { finishRead = resolve; }));
		const write = vi.fn<(continuous: boolean) => Promise<void>>()
			.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOldWrite = reject; }))
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("Current write failed"));
		vi.stubGlobal("cse", { lightingBake: { Read: read, Write: write } });
		const first = await Open(new KeepingBackend({}));
		try {
			const menu = first.doc.Controller<MenuController>("Menu");
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			Click(first.doc, "continuous-lighting");
			Click(first.doc, "continuous-lighting");
			expect(write.mock.calls).toEqual([[true], [false]]);
			finishRead(true);
			await flushPromises();
			expect(menu.Find("continuous-lighting")?.Checked).toBe(false);
			expect(Status(first.doc)).toBe("Manual lighting bake enabled.");

			rejectOldWrite(new Error("Older write failed"));
			await flushPromises();
			expect(Status(first.doc)).toBe("Manual lighting bake enabled.");

			Click(first.doc, "continuous-lighting");
			await flushPromises();
			expect(menu.Find("continuous-lighting")?.Checked).toBe(true);
			expect(Status(first.doc)).toBe("Could not save the lighting bake preference.");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("drops desktop lighting save feedback after the editor is disposed", async () => {
		let rejectWrite!: (error: Error) => void;
		const write = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectWrite = reject; }));
		vi.stubGlobal("cse", { lightingBake: { Read: async () => false, Write: write } });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject", { EngineModules: ["BakedLighting"] });
			const status = first.doc.Controller<StatusBarController>("Status").Panels[0]!;
			Click(first.doc, "continuous-lighting");
			expect(write).toHaveBeenCalledOnce();
			first.doc.Dispose();
			await flushPromises();
			const disposedStatus = status.Text;
			rejectWrite(new Error("Save failed after dispose"));
			await flushPromises();
			expect(status.Text).toBe(disposedStatus);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("reports a lighting preference read failure while startup is still current", async () => {
		let rejectRead!: (error: Error) => void;
		const read = vi.fn(() => new Promise<boolean>((_resolve, reject) => { rejectRead = reject; }));
		vi.stubGlobal("cse", { lightingBake: { Read: read, Write: vi.fn() } });
		const first = await Open(new KeepingBackend({}));
		try {
			expect(read).toHaveBeenCalledOnce();
			rejectRead(new Error("Startup read failed"));
			await flushPromises();
			expect(Status(first.doc)).toBe("Could not read the lighting bake preference.");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps the newest source open when older reads succeed or fail", async () => {
		const first = await Open(new KeepingBackend({}));
		const source = (path: string) => new URL(path, "http://localhost").searchParams.get("path");
		const pending = new Map<string, { Resolve: (response: Response) => void; Reject: (error: Error) => void; }>();
		vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>((resolve, reject) => {
			pending.set(source(url)!, { Resolve: resolve, Reject: reject });
		})));
		try {
			const failed = first.form.OpenPath("Source/Offline.ts");
			const older = first.form.OpenPath("Source/Older.ts");
			const latest = first.form.OpenPath("Source/Latest.ts");
			pending.get("Source/Latest.ts")!.Resolve(new Response("export class Latest {}"));
			await latest;
			pending.get("Source/Older.ts")!.Resolve(new Response("export class Older {}"));
			await older;
			pending.get("Source/Offline.ts")!.Reject(new Error("Connection lost."));
			await failed;
			const code = first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface");
			const host = first.doc.Controller<{ Properties: Record<string, string>; }>("CodeHost");
			expect(code.Properties["path"]).toBe("Source/Latest.ts");
			expect(code.Properties["text"]).toBe("export class Latest {}");
			expect(host.Properties["path"]).toBe("Source/Latest.ts");
			expect(Status(first.doc)).toBe("Source/Latest.ts");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps designer preview and detached window on the latest document and ignores old project reads", async () => {
		const first = await Open(new KeepingBackend({}));
		const pending = new Map<string, (response: Response) => void>();
		vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>((resolve) => {
			pending.set(new URL(url, "http://localhost").searchParams.get("path")!, resolve);
		})));
		const openWindow = vi.spyOn(window, "open").mockReturnValue(null);
		const layout = (Name: string) => Response.json({
			Format: 1, Name, Script: "",
			Root: { Name: "Root", Type: "canvas", X: 0, Y: 0, Width: 200, Height: 100, Props: {}, Children: [] },
		});
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			const older = first.form.OpenPath("Content/UI/Older.ui.json");
			const latest = first.form.OpenPath("Content/UI/Latest.ui.json");
			pending.get("Content/UI/Latest.ui.json")!(layout("Latest"));
			await latest;
			pending.get("Content/UI/Older.ui.json")!(layout("Older"));
			await older;
			const preview = first.doc.Controller<{ Properties: Record<string, string>; }>("DesignPreview");
			expect(preview.Properties["title"]).toBe("Latest");
			Click(first.doc, "design-window");
			expect(new URL(openWindow.mock.calls[0]![0]!).searchParams.get("design")).toBe("Content/UI/Latest.ui.json");

			const abandoned = first.form.OpenPath("Content/UI/Abandoned.ui.json");
			const source = first.form.OpenPath("Source/Abandoned.ts");
			first.form.ClearProject();
			pending.get("Content/UI/Abandoned.ui.json")!(layout("Abandoned"));
			pending.get("Source/Abandoned.ts")!(new Response("export class Abandoned {}"));
			await Promise.all([abandoned, source]);
			expect(preview.Properties["title"]).toBe("Latest");
			expect(Status(first.doc)).toBe("Open a project to begin.");
		} finally { first.unmount(); openWindow.mockRestore(); vi.unstubAllGlobals(); }
	});

	it("opens a detached designer link after project startup selects the default scene", async () => {
		const previousUrl = location.href;
		const path = "Content/UI/Hud.ui.json";
		history.replaceState(null, "", `?design=${encodeURIComponent(path)}`);
		vi.stubGlobal("fetch", vi.fn(async (url: string) => {
			if (url === "/cse-project.json") return Response.json({ Name: "Moon", ProjectFile: "C:/Moon/Moon.cseproject" });
			if (url === "/cse-scene.json?path=") return Response.json({ Path: "Source/Scenes/Start.ts", Text: "", Entities: [] });
			if (url === `/cse-text?path=${encodeURIComponent(path)}`) return Response.json({
				Format: 1, Name: "Hud", Script: "",
				Root: { Name: "Root", Type: "canvas", X: 0, Y: 0, Width: 200, Height: 100, Props: {}, Children: [] },
			});
			return new Response(null, { status: 404 });
		}));
		let first: Awaited<ReturnType<typeof Open>> | undefined;
		try {
			first = await Open(new KeepingBackend({}), StartEditor);
			expect(first.doc.Controller<WindowController>("DesignSpace").Visible).toBe(true);
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("DesignPreview").Properties["path"]).toBe(path);
			expect(Status(first.doc)).toBe("Hud");
		} finally {
			first?.unmount();
			history.replaceState(null, "", previousUrl);
			vi.unstubAllGlobals();
		}
	});

	it("applies confirmed browser renames and keeps open documents and failed renames in place", async () => {
		const from = "Content/Art/";
		const to = "Content/Models/";
		const oldModel = `${from}Lamp.glb`;
		const newModel = `${to}Lamp.glb`;
		const scene = "Source/Scenes/First.ts";
		const untouched = "Content/Artwork/Keep.glb";
		const folder = { Id: "folder-3", Path: `${from}Nested/`, Color: "Gold" };
		const rename = vi.fn(async ({ Path, Name }: { Path: string; Name: string; }) => {
			if (Name === "Taken") return Response.json({ Error: "That name is already in the project." }, { status: 409 });
			return Response.json({ Path: Path === from ? to : `${to}Light.glb` });
		});
		vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
			if (url === "/cse-folders") return Response.json({ Next: 4, Folders: [folder] });
			if (url === "/cse-rename") return rename(JSON.parse(String(options?.body)));
			return new Response(null, { status: 404 });
		}));
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [from, oldModel, untouched], [scene], "C:/Hall/Hall.cseproject");
			await first.form.LoadFolders();
			const browser = first.doc.Controller<{
				Properties: Record<string, string>;
				Events: { Emit(name: string, payload: string): void; };
			}>("BrowserList");
			const content = () => JSON.parse(browser.Properties["content"]!);
			const result = () => JSON.parse(browser.Properties["renameResult"]!);
			first.doc.Controller<ProjectComponentController>("CodeSurface").SetProp("path", null);
			browser.Events.Emit("place", oldModel);
			expect(Status(first.doc)).toBe("Open a scene before adding a model.");
			first.form.LoadSceneFile({ Path: scene, Text: "", Entities: [] });
			browser.Events.Emit("rename", JSON.stringify({ Path: "Source/Scenes/", Name: "Maps" }));
			await flushPromises();
			expect(rename).not.toHaveBeenCalled();
			expect(result()).toEqual({ From: "Source/Scenes/", Error: "Close the open document before renaming it.", Revision: 1 });

			browser.Events.Emit("rename", JSON.stringify({ Path: from, Name: "Taken" }));
			await flushPromises();
			expect(result()).toEqual({ From: from, Error: "That name is already in the project.", Revision: 2 });
			expect(content()).toEqual([from, oldModel, untouched]);
			expect(JSON.parse(browser.Properties["colors"]!)).toEqual([folder]);

			browser.Events.Emit("rename", JSON.stringify({ Path: from, Name: "Models" }));
			await flushPromises();
			expect(rename).toHaveBeenLastCalledWith({ Path: from, Name: "Models" });
			expect(result()).toEqual({ From: from, Path: to, Revision: 3 });
			expect(content()).toEqual([to, newModel, untouched]);
			expect(JSON.parse(browser.Properties["colors"]!)).toEqual([{ ...folder, Path: `${to}Nested/` }]);
			expect(Status(first.doc)).toBe(to);

			browser.Events.Emit("rename", JSON.stringify({ Path: newModel, Name: "Light.glb" }));
			await flushPromises();
			const renamedModel = `${to}Light.glb`;
			expect(result()).toEqual({ From: newModel, Path: renamedModel, Revision: 4 });
			expect(content()).toEqual([to, renamedModel, untouched]);
			browser.Events.Emit("place", oldModel);
			expect(Status(first.doc)).toBe("Choose a model in Content.");
			browser.Events.Emit("place", renamedModel);
			expect(Status(first.doc)).toBe("Light added");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toBe('["Light"]');
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("remaps inspector component paths after a confirmed source folder rename", async () => {
		const from = "Source/Actors/";
		const to = "Source/Characters/";
		const path = `${from}Mover.ts`;
		const neighbor = "Source/ActorsExtra/Other.ts";
		const rename = vi.fn(async () => Response.json({ Path: to }));
		vi.stubGlobal("fetch", rename);
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [], [from, path, neighbor], "C:/Hall/Hall.cseproject");
			first.form.UseTypes([
				{ Name: "Mover", Language: "ts", Text: "class Mover extends Component {}", Path: path },
				{ Name: "Other", Language: "ts", Text: "class Other extends Component {}", Path: neighbor },
				{ Name: "BuiltIn", Language: "ts", Text: "class BuiltIn extends Component {}" },
			]);
			const browser = first.doc.Controller<{
				Properties: Record<string, string>;
				Events: { Emit(name: string, payload: string): void; };
			}>("BrowserList");
			const pane = first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane");
			const catalog = () => JSON.parse(pane.Properties["catalog"]!);
			expect(catalog()).toContainEqual(expect.objectContaining({ Name: "Mover", Path: path }));
			browser.Events.Emit("rename", JSON.stringify({ Path: from, Name: "Characters" }));
			await flushPromises();
			expect(rename).toHaveBeenCalledWith("/cse-rename", expect.objectContaining({
				body: JSON.stringify({ Path: from, Name: "Characters" }),
			}));
			expect(JSON.parse(browser.Properties["source"]!)).toEqual([to, `${to}Mover.ts`, neighbor]);
			expect(catalog()).toEqual(expect.arrayContaining([
				expect.objectContaining({ Name: "Mover", Path: `${to}Mover.ts` }),
				expect.objectContaining({ Name: "Other", Path: neighbor }),
				expect.objectContaining({ Name: "BuiltIn" }),
			]));
			expect(catalog().find((entry: { Name: string; }) => entry.Name === "BuiltIn")).not.toHaveProperty("Path");
			expect(catalog()).not.toContainEqual(expect.objectContaining({ Path: path }));
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("opens an enabled plugin without a ready tab in its own dialog", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.PluginHost("Hello").RemoveTab("hello");
			expect(first.doc.Controller<ButtonController>("BtnPlugin").Visible).toBe(false);
			first.form.OpenTool("plugin-Hello");
			await flushPromises();
			const dialogs = first.doc.Dialogs!;
			expect(dialogs.Open).toHaveLength(1);
			const plugin = dialogs.Open.at(-1)!.Document!;
			const surface = plugin.Controller<{ Properties: Record<string, string>; }>("DetachedPlugin");
			expect(surface.Properties["text"]).toBe("Hello from the sample editor plugin.");
			expect(Status(first.doc)).toBe("Hello plugin loaded");
			expect(first.doc.Controller<ButtonController>("BtnPlugin").Visible).toBe(false);
			expect(plugin.Close()).toBe(true);
			await flushPromises();
			expect(dialogs.Open).toHaveLength(0);
			expect(Status(first.doc)).toBe("Hello plugin unloaded");
			expect(first.form.PluginOn("Hello")).toBe(true);
		} finally { first.unmount(); }
	});

	it("publishes imported bundle files only to the project that started the import", async () => {
		const first = await Open(new KeepingBackend({}));
		let finish!: (response: Response) => void;
		const upload = vi.fn((_url: string, _options: RequestInit) => new Promise<Response>((resolve) => { finish = resolve; }));
		vi.stubGlobal("fetch", upload);
		const file = (name: string, text: string) => {
			const selected = new File([text], name);
			Object.defineProperties(selected, {
				webkitRelativePath: { value: `Bundle/${name}` },
				arrayBuffer: { value: async () => new TextEncoder().encode(text).buffer },
			});
			return selected;
		};
		try {
			const model = '{"asset":{"version":"2.0"},"buffers":[{"uri":"model.bin","byteLength":4}]}';
			const files = [file("model.gltf", model), file("model.bin", "mesh")];
			const browser = first.doc.Controller<{
				Properties: Record<string, string>;
				Events: { Emit(name: string, payload: unknown): void; };
			}>("BrowserList");
			first.form.ShowProject("Moon", ["Content/Existing.glb"], [], "C:/Moon/Moon.cseproject");
			browser.Events.Emit("importFolder", { Folder: "Content/Assets/", Files: files });
			await flushPromises();
			expect(upload).toHaveBeenCalledTimes(1);
			expect(upload.mock.calls[0]![0]).toBe("/cse-import-bundle");
			expect(JSON.parse(String(upload.mock.calls[0]![1].body))).toEqual({
				Folder: "Content/Assets/", Model: "model.gltf",
				Files: [{ Path: "model.gltf", Data: btoa(model) }, { Path: "model.bin", Data: btoa("mesh") }],
			});
			expect(JSON.parse(browser.Properties["content"]!)).toEqual(["Content/Existing.glb"]);
			finish(Response.json({ Path: "Content/Assets/model.gltf" }));
			await flushPromises();
			expect(JSON.parse(browser.Properties["content"]!)).toEqual(["Content/Existing.glb", "Content/Assets/model.gltf", "Content/Assets/model.bin"]);
			expect(Status(first.doc)).toBe("Imported Content/Assets/model.gltf");

			browser.Events.Emit("importFolder", { Folder: "Content/Late/", Files: files });
			await flushPromises();
			expect(upload).toHaveBeenCalledTimes(2);
			first.form.ShowProject("Sun", ["Content/Sun.glb"], [], "C:/Sun/Sun.cseproject");
			finish(Response.json({ Path: "Content/Late/model.gltf" }));
			await flushPromises();
			expect(JSON.parse(browser.Properties["content"]!)).toEqual(["Content/Sun.glb"]);
			expect(Status(first.doc)).toBe("Sun");
			browser.Events.Emit("import", { Folder: "Content/", File: files[0] });
			expect(upload).toHaveBeenCalledTimes(3);
			first.form.ClearProject();
			finish(Response.json({ Error: "Late import failure" }, { status: 500 }));
			await flushPromises();
			expect(JSON.parse(browser.Properties["content"]!)).toEqual([]);
			expect(Status(first.doc)).toBe("Open a project to begin.");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("shows the current project module summary in the editor console", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const menu = first.doc.Controller<MenuController>("Menu");
			const output = first.doc.Controller<{ Visible: boolean; Value: string; }>("PageConsole");
			expect(menu.Find("project-modules")?.Disabled).toBe(true);
			expect(output.Visible).toBe(false);
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject", {
				ModuleSummary: { Required: ["Render"], Direct: ["Physics"], Indirect: ["Audio", "SDF"] },
			});
			Click(first.doc, "project-modules");
			expect(output.Visible).toBe(true);
			expect(output.Value.split("\n").slice(-3)).toEqual([
				"Required by the engine: Render",
				"Direct dependencies: Physics",
				"Transitive and plugin dependencies: Audio, SDF",
			]);
			expect(Status(first.doc)).toBe("Project modules (Game Dev)");
			first.form.ShowProject("Sun", [], [], "C:/Sun/Sun.cseproject", {
				ModuleSummary: { Required: [], Direct: [], Indirect: [] },
			});
			Click(first.doc, "project-modules");
			expect(output.Visible).toBe(true);
			expect(output.Value.endsWith([
				"Required by the engine: None",
				"Direct dependencies: None",
				"Transitive and plugin dependencies: None",
			].join("\n"))).toBe(true);
			first.form.ClearProject();
			expect(menu.Find("project-modules")?.Disabled).toBe(true);
		} finally { first.unmount(); }
	});

	it("routes scene toolbar and context commands through the viewport and authored scene", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const source = 'export const scene = { id: "hall", entities: [Ent("Lamp", [], { position: [0, 1, 0] })] };';
			const scene = ReadSceneSource(source);
			if ("Error" in scene) throw new Error(scene.Error);
			first.form.LoadSceneFile({ Path: "Source/Scenes/Hall.ts", Text: source, Entities: scene.Entities });
			type SceneWidget = {
				Properties: Record<string, unknown>;
				Events: { Emit(name: string, payload?: string): void; };
			};
			const viewport = first.doc.Controller<SceneWidget>("ViewportHost");
			const graph = first.doc.Controller<SceneWidget>("GraphList");
			const button = (name: string) => first.doc.Controller<ButtonController>(name);
			button("BtnSelect").PerformClick();
			expect(viewport.Properties["tool"]).toBe("select");
			button("BtnFreeflow").PerformClick();
			expect(viewport.Properties["tool"]).toBe("freeflow");
			viewport.Events.Emit("tool", "move");
			expect(button("BtnMove").IsDefault).toBe(true);
			const initialSnap = button("BtnSnap").IsDefault;
			button("BtnSnap").PerformClick();
			expect(viewport.Properties["snap"]).toBe(!initialSnap);
			viewport.Events.Emit("toggleSnap");
			expect(viewport.Properties["snap"]).toBe(initialSnap);
			const initialBackground = button("BtnBackground").IsDefault;
			button("BtnBackground").PerformClick();
			expect(viewport.Properties["editorBackground"]).toBe(!initialBackground);

			button("BtnFocus").PerformClick();
			expect(viewport.Properties["cameraRequest"]).toMatch(/^selection:\d+$/);
			button("BtnFrameAll").PerformClick();
			const camera = String(viewport.Properties["cameraRequest"]);
			expect(camera).toMatch(/^scene:\d+$/);
			graph.Events.Emit("sceneCommand", "frame-all");
			expect(viewport.Properties["cameraRequest"]).not.toBe(camera);
			expect(viewport.Properties["cameraRequest"]).toMatch(/^scene:\d+$/);
			viewport.Events.Emit("sceneCommand", "focus");
			expect(viewport.Properties["cameraRequest"]).toMatch(/^selection:\d+$/);

			viewport.Events.Emit("select", "Lamp");
			const marks = viewport.Properties["marks"];
			viewport.Events.Emit("transform", JSON.stringify({ Name: "Lamp", Position: [8, 9, 10] }));
			const modified = viewport.Properties["marks"];
			expect(modified).not.toBe(marks);
			viewport.Events.Emit("undo");
			expect(viewport.Properties["marks"]).toBe(marks);
			viewport.Events.Emit("redo");
			expect(viewport.Properties["marks"]).toBe(modified);

			graph.Events.Emit("sceneCommand", "duplicate");
			expect(JSON.parse(String(graph.Properties["names"]))).toEqual(["Lamp", "Lamp 2"]);
			viewport.Events.Emit("sceneCommand", "cut");
			expect(JSON.parse(String(graph.Properties["names"]))).toEqual(["Lamp"]);
			graph.Events.Emit("sceneCommand", "paste");
			expect(JSON.parse(String(graph.Properties["names"]))).toEqual(["Lamp", "Lamp 2"]);
		} finally { first.unmount(); }
	});


	it("routes explicit map Transform presence and shared group creation into history", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const source = JSON.stringify({ version: 1, id: "group", name: "Group", description: "",
				entities: [{ localEntityId: "root", name: "Root", hasTransform: false, components: [] }] });
			const scene = ReadMapSceneSource(source);
			if ("Error" in scene) throw new Error(scene.Error);
			first.form.LoadSceneFile({ Path: "Content/Maps/Group.csemap", Text: source, Entities: scene.Entities });
			await flushPromises();
			const action = () => document.querySelector<HTMLButtonElement>("[data-transform-presence]")!;
			const field = () => document.querySelector('[aria-label="Position.x"]');
			expect(action().textContent).toBe("Add Transform");
			expect(field()).toBeNull();
			action().click();
			await flushPromises();
			expect(action().textContent).toBe("Remove Transform");
			expect(field()).not.toBeNull();
			action().click();
			await flushPromises();
			expect(field()).toBeNull();
			first.form.Undo();
			await flushPromises();
			expect(field()).not.toBeNull();
			first.form.Redo();
			await flushPromises();
			expect(field()).toBeNull();
			for (const surface of ["hierarchy", "viewport"]) {
				document.querySelector<HTMLButtonElement>('[data-add-entity="' + surface + '"]')!.click();
				await flushPromises();
				const menu = document.querySelector('[role="menu"][aria-label="Scene commands"]')!;
				const group = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent === "Group (no Transform)")!;
				group.click();
				await flushPromises();
				expect(document.querySelector('[data-graph-list] button[aria-pressed="true"]')?.textContent).toBe("Group");
				expect(action().textContent).toBe("Add Transform");
				first.form.Undo();
				await flushPromises();
			}
		} finally { first.unmount(); }
	});


	it("routes graph context actions into the authored scene and its undo history", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.LoadSceneFile({ Path: "Source/Scenes/Hall.ts", Text: "", Entities: [
				{ Name: "Parent", Components: [] },
				{ Name: "Lamp", Parent: "Parent", Components: [] },
			] });
			await flushPromises();
			const graph = document.querySelector<HTMLElement>("[data-graph-list]")!;
			const row = (name: string) => [...graph.querySelectorAll<HTMLButtonElement>("button[data-depth]")]
				.find((button) => button.textContent === name);
			const open = async (trigger: HTMLElement) => {
				trigger.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
				await flushPromises();
				const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Scene commands"]')!;
				return (name: string) => [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
					.find((button) => button.textContent?.trim().replace(/ ›$/, "") === name)!;
			};

			const background = await open(graph);
			expect(background("Paste").disabled).toBe(true);
			background("Add Entity").click();
			await flushPromises();
			background("Empty").click();
			await flushPromises();
			expect(row("Entity")).toBeDefined();
			Click(first.doc, "undo");
			await flushPromises();
			expect(row("Entity")).toBeUndefined();

			for (const surface of ["hierarchy", "viewport"]) {
				const button = document.querySelector<HTMLButtonElement>(`[data-add-entity="${surface}"]`)!;
				expect(button.textContent).toBe("Add Entity");
				button.click();
				await flushPromises();
				const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Scene commands"]')!;
				const empty = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
					.find(item => item.textContent === "Empty")!;
				expect(empty).toBeDefined();
				expect(document.activeElement).toBe(empty);
				empty.click();
				await flushPromises();
				expect(row("Entity")?.getAttribute("aria-pressed")).toBe("true");
				expect(document.activeElement).toBe(button);
				Click(first.doc, "undo");
				await flushPromises();
				expect(row("Entity")).toBeUndefined();
			}

			const selection = await open(row("Lamp")!);
			expect(row("Lamp")?.getAttribute("aria-pressed")).toBe("true");
			selection("Copy").click();
			await flushPromises();
			expect(Status(first.doc)).toBe("Lamp copied");
			expect(row("Lamp")?.getAttribute("data-depth")).toBe("1");
			expect((await open(graph))("Paste").disabled).toBe(false);

			(await open(row("Lamp")!))("Move to scene root").click();
			await flushPromises();
			expect(row("Lamp")?.getAttribute("data-depth")).toBe("0");
			Click(first.doc, "undo");
			await flushPromises();
			expect(row("Lamp")?.getAttribute("data-depth")).toBe("1");

			(await open(row("Lamp")!))("Remove").click();
			await flushPromises();
			expect(row("Lamp")).toBeUndefined();
			expect(row("Parent")).toBeDefined();
			Click(first.doc, "undo");
			await flushPromises();
			expect(row("Lamp")?.getAttribute("data-depth")).toBe("1");
		} finally { first.unmount(); }
	});

	it("keeps scene menu keyboard focus and outside listeners within its open lifetime", async () => {
		const first = await Open(new KeepingBackend({}));
		first.form.LoadSceneFile({ Path: "Source/Scenes/Empty.ts", Text: "", Entities: [] });
		await flushPromises();
		const add = vi.spyOn(document, "addEventListener");
		const remove = vi.spyOn(document, "removeEventListener");
		const graph = document.querySelector<HTMLElement>("[data-graph-list]")!;
		const popup = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Scene commands"]');
		const press = (target: EventTarget, key: string, shiftKey = false) =>
			target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, shiftKey, bubbles: true, cancelable: true }));
		const pointer = (target: EventTarget) => target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		const label = () => document.activeElement?.textContent?.trim().replace(/ ›$/, "");
		try {
			graph.focus();
			expect(press(graph, "F10", true)).toBe(false);
			await flushPromises();
			expect(label()).toBe("Add Entity");
			expect(press(document.activeElement!, "ArrowUp")).toBe(false);
			expect(label()).toBe("Frame All");
			expect(press(document.activeElement!, "ArrowDown")).toBe(false);
			expect(label()).toBe("Add Entity");
			expect(press(document.activeElement!, "Unidentified")).toBe(true);
			expect(label()).toBe("Add Entity");
			pointer(document.activeElement!);
			await flushPromises();
			expect(popup()).not.toBeNull();
			press(document.activeElement!, "Escape");
			await flushPromises();
			expect(popup()).toBeNull();
			expect(document.activeElement).toBe(graph);

			press(graph, "ContextMenu");
			await flushPromises();
			expect(popup()).not.toBeNull();
			pointer(document.body);
			await flushPromises();
			expect(popup()).toBeNull();

			press(graph, "ContextMenu");
			pointer(document.body);
			await flushPromises();
			expect(popup()).toBeNull();

			press(graph, "ContextMenu");
			await flushPromises();
			expect(popup()).not.toBeNull();
		} finally { first.unmount(); }
		expect(popup()).toBeNull();
		const capture = (calls: typeof add.mock.calls) => calls.filter(([event, , options]) => event === "pointerdown" && options === true);
		const registered = capture(add.mock.calls);
		expect(registered).toHaveLength(4);
		const listener = registered[0]![1];
		expect(registered.every(([, handler]) => handler === listener)).toBe(true);
		const removed = capture(remove.mock.calls).filter(([, handler]) => handler === listener);
		expect(removed).toEqual(registered);
	});

	it("applies inspector transform drafts atomically and routes undo and redo into scene history", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const text = 'Ent("Lamp", [], { position: [0, 1, 0], localEntityId: "lamp" })';
			const parsed = ReadSceneSource(text);
			if ("Error" in parsed) throw new Error(parsed.Error);
			first.form.LoadSceneFile({ Path: "Source/Scenes/Hall.ts", Text: text, Entities: parsed.Entities });
			first.form.SelectEntity("Lamp");
			await flushPromises();
			const inspector = document.querySelector("[data-inspector-pane]")!;
			const action = (name: string) => [...inspector.querySelectorAll<HTMLButtonElement>(".editor-inspector__transform-actions button")]
				.find((button) => button.textContent === name)!;
			const field = (name: string) => inspector.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
			const enter = (name: string, value: string) => {
				const input = field(name);
				input.value = value;
				input.dispatchEvent(new Event("input", { bubbles: true }));
			};
			const marks = (widget: string) => first.doc.Controller<{ Properties: Record<string, string>; }>(widget).Properties["marks"];
			const menu = first.doc.Controller<MenuController>("Menu");
			const original = marks("ViewportHost");
			expect(action("Apply").disabled).toBe(true);
			enter("Position.x", "4");
			enter("Rotation.z", "invalid");
			await flushPromises();
			action("Apply").click();
			await flushPromises();
			expect(Status(first.doc)).toBe("Rotation.z needs a number.");
			expect(marks("ViewportHost")).toBe(original);
			expect(marks("SceneMap")).toBe(original);
			expect(menu.Find("undo")?.Disabled).toBe(true);
			expect(field("Position.x").value).toBe("4");

			enter("Rotation.z", "90");
			await flushPromises();
			action("Apply").click();
			await flushPromises();
			const edited = marks("ViewportHost");
			expect(JSON.parse(edited!)[0]).toMatchObject({ Name: "Lamp", X: 4 });
			expect(marks("SceneMap")).toBe(edited);
			expect(Status(first.doc)).toBe("Lamp transformed");
			expect(action("Apply").disabled).toBe(true);
			expect(menu.Find("undo")?.Disabled).toBe(false);

			const historyKey = (options: KeyboardEventInit) => {
				const event = new KeyboardEvent("keydown", { code: "KeyZ", bubbles: true, cancelable: true, ...options });
				action("Reset").dispatchEvent(event);
				expect(event.defaultPrevented).toBe(true);
			};
			historyKey({ metaKey: true });
			await flushPromises();
			expect(marks("ViewportHost")).toBe(original);
			expect(marks("SceneMap")).toBe(original);
			expect(field("Position.x").value).toBe("0");
			expect(menu.Find("undo")?.Disabled).toBe(true);
			expect(menu.Find("redo")?.Disabled).toBe(false);

			historyKey({ ctrlKey: true, shiftKey: true });
			await flushPromises();
			expect(marks("ViewportHost")).toBe(edited);
			expect(marks("SceneMap")).toBe(edited);
			expect(field("Position.x").value).toBe("4");
			expect(Number(field("Rotation.z").value)).toBeCloseTo(90);
			expect(menu.Find("redo")?.Disabled).toBe(true);
		} finally { first.unmount(); }
	});

	it("publishes only the newest project plugin load to the editor menu", async () => {
		let finishOld!: (response: Response) => void;
		const oldResponse = new Promise<Response>((resolve) => { finishOld = resolve; });
		vi.stubGlobal("fetch", vi.fn(async (url: string) =>
			url.startsWith("/cse-text") ? oldResponse : new Response(null, { status: 404 })));
		const first = await Open(new KeepingBackend({}));
		const oldLoad = first.form.LoadProjectPlugins(["Content/EditorPlugins.json"]);
		try {
			await first.form.LoadProjectPlugins([]);
			const menu = first.doc.Controller<MenuController>("Menu");
			const current = menu.Items[0];
			expect(first.form.PluginOn("Hello")).toBe(true);
			finishOld(Response.json({ FileVersion: 1, Enabled: { Hello: false } }));
			await oldLoad;
			expect(first.form.PluginOn("Hello")).toBe(true);
			expect(menu.Items[0]).toBe(current);
		} finally {
			finishOld(new Response(null, { status: 503 }));
			await Promise.allSettled([oldLoad]);
			first.unmount();
			vi.unstubAllGlobals();
		}
	});

	it.each(["replace", "clear", "dispose"] as const)("retires pending project plugin reads and writes on %s", async (lifetime) => {
		let finishRead!: (response: Response) => void;
		let finishWrite!: (response: Response) => void;
		const read = new Promise<Response>((resolve) => { finishRead = resolve; });
		const write = new Promise<Response>((resolve) => { finishWrite = resolve; });
		const fetch = vi.fn(async (url: string) => {
			if (url.startsWith("/cse-text")) return read;
			if (url === "/cse-create") return write;
			return new Response(null, { status: 404 });
		});
		vi.stubGlobal("fetch", fetch);
		const first = await Open(new KeepingBackend({}));
		try {
			const project = "C:/Hall/Hall.cseproject";
			first.form.ShowProject("Hall", [], [], project);
			await first.form.LoadProjectPlugins([]);
			const pending = [
				first.form.SetPluginEnabled("Hello", false),
				first.form.LoadProjectPlugins(["Content/EditorPlugins.json"]),
			];
			expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/cse-create", expect.stringContaining("/cse-text")]);
			if (lifetime === "replace") first.form.ShowProject("Replacement", [], [], project);
			if (lifetime === "clear") first.form.ClearProject();
			if (lifetime === "dispose") first.doc.Dispose();
			const enabledAfterRetirement = first.form.PluginOn("Hello");
			const menu = first.doc.Controller<MenuController>("Menu");
			const current = menu.Items[0];

			finishWrite(lifetime === "clear" ? Response.json({ Error: "Old save failed." }, { status: 409 })
				: Response.json({ Path: "Content/EditorPlugins.json" }));
			finishRead(Response.json({ FileVersion: 1, Enabled: { Hello: false } }));
			const results = await Promise.allSettled(pending);
			expect({
				enabledAfterRetirement,
				enabledAfterSettlement: first.form.PluginOn("Hello"),
				outcomes: results.map((result) => result.status),
				stableMenu: menu.Items[0] === current,
			}).toEqual({
				enabledAfterRetirement: true,
				enabledAfterSettlement: true,
				outcomes: ["fulfilled", "fulfilled"],
				stableMenu: true,
			});
		} finally {
			finishRead(new Response(null, { status: 503 }));
			finishWrite(new Response(null, { status: 503 }));
			first.unmount();
			await flushPromises();
			vi.unstubAllGlobals();
		}
	});

	it("renders map inspection results only for the current project and request", async () => {
		const path = "Content/Maps/Arena.csemap";
		const project = "C:/Hall/Hall.cseproject";
		let finish!: (response: Response) => void;
		const fetch = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
		vi.stubGlobal("fetch", fetch);
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Hall", [path], [], project);
			const browser = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("BrowserList");
			const pane = first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane");
			const emit = () => browser.Events.Emit("inspectMap", path);
			const preview = () => JSON.parse(pane.Properties["mapPreview"] || '""') as unknown;
			browser.Events.Emit("inspectMap", "Source/Scenes/Legacy.ts");
			browser.Events.Emit("inspectMap", "Content/Maps/Missing.csemap");
			expect(fetch).not.toHaveBeenCalled();

			emit();
			expect(preview()).toEqual({ path, loading: true });
			finish(Response.json({ Path: path, Text: "{}", Entities: [] }));
			await flushPromises();
			expect(preview()).toEqual({ path, stats: { entities: 0, components: 0 } });

			browser.Events.Emit("updateMapPreview", path);
			await flushPromises();
			expect(fetch).toHaveBeenCalledTimes(1);
			expect(preview()).toMatchObject({ path, error: "Open this map in the Scene viewport before updating its preview." });

			emit();
			first.form.ShowProject("Replacement", [path], [], "C:/Other/Other.cseproject");
			finish(Response.json({ Error: "Old map unavailable." }, { status: 404 }));
			await flushPromises();
			expect(preview()).toBe("");
		} finally {
			finish?.(new Response(null, { status: 503 }));
			first.unmount();
			vi.unstubAllGlobals();
		}
	});

	it("opens editor and project preferences through the main menu", async () => {
		const first = await Open(new KeepingBackend({ "Editor.FontSize": 17 }));
		let finishProject!: (response: Response) => void;
		const project = new Promise<Response>((resolve) => { finishProject = resolve; });
		const fetch = vi.fn(async (url: string) => url === "/cse-project.json"
			? project : new Response(null, { status: 404 }));
		vi.stubGlobal("fetch", fetch);
		try {
			first.form.ShowProject("Hall", [], [], "C:/Hall/Hall.cseproject");
			const dialogs = first.doc.Dialogs!;
			Click(first.doc, "editor-preferences");
			expect(dialogs.Open).toHaveLength(1);
			const editor = dialogs.Open.at(-1)!.Document!;
			expect(editor.Controller<SpinnerController>("FontSize").Value).toBe(17);
			expect(editor.Controller<ButtonController>("SavePreferences").Enabled).toBe(true);
			expect(fetch).not.toHaveBeenCalled();
			expect(editor.Close()).toBe(true);
			expect(dialogs.Open).toHaveLength(0);

			Click(first.doc, "project-preferences");
			expect(dialogs.Open).toHaveLength(1);
			const settings = dialogs.Open.at(-1)!.Document!;
			expect(settings.Controller<CheckBoxController>("Shadows")).toBeDefined();
			const save = settings.Controller<ButtonController>("SavePreferences");
			expect(save.Enabled).toBe(false);
			expect(fetch.mock.calls).toEqual([["/cse-project.json"]]);
			finishProject(Response.json({ Name: "Hall", Content: [] }));
			await flushPromises();
			expect(save.Enabled).toBe(true);
			expect(settings.Close()).toBe(true);
			expect(dialogs.Open).toHaveLength(0);
			expect(fetch.mock.calls).toEqual([["/cse-project.json"]]);
		} finally {
			first.unmount();
			finishProject(new Response(null, { status: 503 }));
			await flushPromises();
			vi.unstubAllGlobals();
		}
	});

	it("uses readable defaults when persisted font size and UI scale are invalid", async () => {
		const first = await Open(new KeepingBackend({
			"Editor.FontSize": "invalid",
			"Editor.UiScale": 0,
		}));
		try {
			const root = document.documentElement;
			expect(root.style.getPropertyValue("--editor-font-size")).toBe("14px");
			expect(root.style.getPropertyValue("--editor-ui-scale")).toBe("1");
			const { Document } = first.form.OpenPreferences("Editor");
			expect(Document.Controller<SpinnerController>("UiScale").Value).toBe(100);
			expect(Document.Close()).toBe(true);
			expect(first.form.PluginPinned("unknown")).toBe(true);
		} finally {
			first.unmount();
		}
	});

	it("shows plugins without optional metadata and ignores a retired tab click", async () => {
		const version = Object.getOwnPropertyDescriptor(HelloPlugin, "Version")!;
		const author = Object.getOwnPropertyDescriptor(HelloPlugin, "Author")!;
		const first = await Open(new KeepingBackend({}));
		try {
			delete HelloPlugin.Version;
			delete HelloPlugin.Author;
			expect(first.form.PluginPreferences()).toContainEqual({
				Id: "Hello", Label: "Hello", Version: "", Author: "", Enabled: true,
			});
			first.form.PluginHost("Hello").RemoveTab("hello");
			first.doc.Controller<{ Events: { Emit(name: string): void } }>("BtnPlugin").Events.Emit("click");
			expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
			expect(first.doc.Controller<WindowController>("PluginSpace").Visible).toBe(false);
		} finally {
			Object.defineProperty(HelloPlugin, "Version", version);
			Object.defineProperty(HelloPlugin, "Author", author);
			first.unmount();
		}
	});

	it("keeps designer bridge theme and menu commands in the editor shell", async () => {
		const settings: Record<string, FJsonValue> = {};
		const first = await Open(new KeepingBackend(settings));
		try {
			first.form.ShowWorkspace("design");
			const designer = first.doc.Controller<{
				Properties: Record<string, string | boolean>;
				Events: { Emit(name: string, value: string): void; };
			}>("DesignerHost");
			expect(designer.Properties["shown"]).toBe(true);
			const menus = JSON.parse(String(designer.Properties["shellMenus"]));
			expect(menus).toEqual(expect.arrayContaining([
				expect.objectContaining({ Id: "edit", Items: expect.arrayContaining([expect.objectContaining({ Id: "editor-preferences" })]) }),
				expect.objectContaining({ Id: "tools" }),
			]));
			designer.Events.Emit("theme", String(CraftDark));
			expect(designer.Properties["themeIndex"]).toBe(String(CraftDark));
			expect(ProgramLook().Kit).toBe(Themes[CraftDark]!.Theme.Kit);
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(menu.Find(`theme-${CraftDark}`)?.Checked).toBe(true);
			await Application.Host.Settings.Flush();
			expect(settings["Editor.Theme"]).toBe(Themes[CraftDark]!.Label);
			designer.Events.Emit("theme", "invalid");
			expect(Status(first.doc)).toBe(Themes[CraftDark]!.Label);
			expect(designer.Properties["themeIndex"]).toBe(String(CraftDark));

			const dialogs = first.doc.Dialogs!;
			designer.Events.Emit("command", "missing-command");
			expect(dialogs.Open).toHaveLength(0);
			designer.Events.Emit("command", "editor-preferences");
			await flushPromises();
			expect(dialogs.Open).toHaveLength(1);
			const preferences = dialogs.Open.at(-1)!.Document!;
			expect(preferences.Controller<SpinnerController>("FontSize").Value).toBeGreaterThan(0);
			expect(preferences.Close()).toBe(true);
		} finally { first.unmount(); }
	});

	it("keeps the most recent editor console messages and clears the buffer with its button", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			first.doc.Controller<ButtonController>("BtnConsole").PerformClick();
			const clear = first.doc.Controller<ButtonController>("ClearConsole");
			const output = first.doc.Controller<{ Visible: boolean; Value: string; }>("PageConsole");
			const source = first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost");
			expect(clear.Visible).toBe(true);
			expect(output.Visible).toBe(true);
			clear.PerformClick();
			expect(output.Value).toBe("");
			for (let index = 0; index <= 250; index++) source.Events.Emit("message", `Message ${index}`);
			const retained = output.Value.split("\n");
			expect(retained).toHaveLength(250);
			expect(retained[0]).toBe("Message 1");
			expect(retained.at(-1)).toBe("Message 250");
			expect(Status(first.doc)).toBe("Message 250");
			source.Events.Emit("message", "");
			expect(output.Value.split("\n")).toEqual(retained);
			clear.PerformClick();
			expect(output.Value).toBe("");
			source.Events.Emit("message", "Next message");
			expect(output.Value).toBe("Next message");
		} finally { first.unmount(); }
	});

	it("retains an already visible console's weight when applying a saved layout", async () => {
		const first = await Open(new KeepingBackend({
			"Editor.Layouts": [{ Name: "Console", Splits: { CenterSplit: [0.5, 0.25, 0.25] }, Hidden: [], Console: true }],
		}));
		try {
			first.form.ApplyLayout("Console");
			expect(first.doc.Controller<{ Visible: boolean }>("PageConsole").Visible).toBe(true);
			const split = first.doc.Controller<SplitController>("CenterSplit");
			expect(split.Weights).toEqual([0.5, 0.25, 0.25]);
			first.form.ToggleConsole();
			first.form.ToggleConsole();
			split.SetWeights([0.5, 0.25]);
			first.form.ToggleConsole();
			first.form.ToggleConsole();
			expect(split.Weights).toEqual([0.5, 0.25, 0.25]);
		} finally {
			first.unmount();
		}
	});

	it("scrolls an open console and retires its pending scroll on document disposal", async () => {
		vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
		const first = await Open(new KeepingBackend({}));
		try {
			const consoleOutput = () => document.querySelector<HTMLTextAreaElement>('[data-name="PageConsole"] textarea, textarea[data-name="PageConsole"]')!;
			first.form.ToggleConsole();
			await flushPromises();
			const output = consoleOutput();
			Object.defineProperty(output, "scrollHeight", { value: 400 });
			await vi.advanceTimersByTimeAsync(32);
			expect(output.scrollTop).toBe(400);

			first.form.ToggleConsole();
			output.scrollTop = 0;
			first.form.ToggleConsole();
			first.form.ToggleConsole();
			await vi.advanceTimersByTimeAsync(32);
			expect(output.scrollTop).toBe(0);

			first.form.ToggleConsole();
			await flushPromises();
			first.doc.Dispose();
			await vi.advanceTimersByTimeAsync(32);
			expect(output.scrollTop).toBe(0);
		} finally { first.unmount(); vi.useRealTimers(); }
	});

	it(
		"waits for module preparation before mounting the game",
		async () => {
			const origin = "http://127.0.0.1:1234/";
			let readiness: {
				server: number;
				status: { state: "preparing" | "ready"; };
			} = {
				server: 1,
				status: { state: "preparing" },
			};
			const prepare = vi.fn(async () => origin);
			const read = vi.fn(async () => readiness);
			vi.stubGlobal("cse", { projects: {
				PrepareGamePreview: prepare,
				ReadGameModuleReadiness: read,
			} });
			const first = await Open(new KeepingBackend({}));
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			try {
				first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
				const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
				const playing = first.form.Play();
				await flushPromises();
				expect(prepare).toHaveBeenCalledOnce();
				expect(read).toHaveBeenCalled();
				expect(host.Properties["url"]).toBe("");

				readiness = { server: 1, status: { state: "ready" } };
				await vi.advanceTimersByTimeAsync(1000);
				await flushPromises();
				await playing;
				expect(host.Properties["url"]).toBe(origin);
			}
			finally {
				first.form.Stop();
				first.unmount();
				vi.useRealTimers();
				vi.unstubAllGlobals();
			}
		},
	);

	it(
		"retries failed module preparation before opening the game",
		async () => {
			const origin = "http://127.0.0.1:1234/";
			let readiness: {
				server: number;
				status:
					| { state: "preparing" | "ready"; }
					| { state: "failed"; error: string; };
			} = {
				server: 1,
				status: { state: "failed", error: "broken import" },
			};
			const prepare = vi.fn(async () => origin);
			const read = vi.fn(async () => readiness);
			const retry = vi.fn(async () => {
				readiness = { server: 1, status: { state: "preparing" } };
				return readiness;
			});
			vi.stubGlobal("cse", { projects: {
				PrepareGamePreview: prepare,
				ReadGameModuleReadiness: read,
				RetryGameModulePreparation: retry,
			} });
			const first = await Open(new KeepingBackend({}));
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			try {
				first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
				await flushPromises();
				expect(first.doc.Controller<{ Label: string; }>("BtnPlay").Label).toBe("Retry");
				const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
				const playing = first.form.Play();
				await flushPromises();
				expect(retry).toHaveBeenCalledOnce();
				expect(host.Properties["url"]).toBe("");
				readiness = { server: 1, status: { state: "ready" } };
				await vi.advanceTimersByTimeAsync(500);
				await flushPromises();
				await playing;
				expect(host.Properties["url"]).toBe(origin);
			}
			finally {
				first.form.Stop();
				first.unmount();
				vi.useRealTimers();
				vi.unstubAllGlobals();
			}
		},
	);

	it(
		"does not poll or offer a game preview for Program projects",
		async () => {
			const prepare = vi.fn(async () => "http://127.0.0.1:1234/");
			const read = vi.fn(async () => null);
			vi.stubGlobal("cse", { projects: {
				PrepareGamePreview: prepare,
				ReadGameModuleReadiness: read,
			} });
			const first = await Open(new KeepingBackend({}));
			try {
				first.form.ShowProject(
					"Tools", [], [], "C:/Tools/Tools.cseproject",
					{ Kind: "Program" },
				);
				await flushPromises();
				expect(read).not.toHaveBeenCalled();
				expect(first.doc.Controller<{ Enabled: boolean; }>("BtnPlay").Enabled)
					.toBe(false);
				await first.form.Play();
				expect(prepare).not.toHaveBeenCalled();
				await expect(first.form.PrepareGamePreview()).rejects.toThrow(
					"not available for Program projects",
				);
				expect(read).not.toHaveBeenCalled();
			}
			finally {
				first.unmount();
				vi.unstubAllGlobals();
			}
		},
	);


	it("routes owned compile and catalog diagnostics to the form and applies last-good types", async () => {
		let compile: import("../../../../CSEngine/Core/Source/Engine/Projects/ProjectCompileStatus").FGameCompileSnapshot = {
			server: 1, status: { state: "building", revision: 1, completed: 0, successful: 0, error: null },
		};
		let catalog: import("../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus").FGameScriptCatalogSnapshot = {
			server: 1,
			status: { state: "ready", revision: 1, completed: 1, successful: 1, error: null, entries: [{
				Name: "CObserved", File: "/Moon/Source/Observed.ts", Path: "Source/Observed.ts",
				Export: "CObserved", Module: "Game", Text: "export class CObserved extends CComponent {}",
				bRequiresTransform: false,
			}] },
			managed: { state: "absent", revision: 0, completed: 0, successful: 0, error: null, catalog: null },
		};
		const readCompile = vi.fn(async () => compile);
		const readCatalog = vi.fn(async () => catalog);
		vi.stubGlobal("cse", { projects: { ReadGameCompileStatus: readCompile, ReadGameScriptCatalog: readCatalog } });
		const first = await Open(new KeepingBackend({}));
		await GetQuasarServices().Ready();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			const file = "C:/Moon/Moon.cseproject";
			first.form.ShowProject("Moon", [], [], file);
			first.form.UseOutline([{ Name: "Object", Components: [] }]);
			await flushPromises();
			expect(readCompile).toHaveBeenCalledWith(file);
			expect(readCatalog).toHaveBeenCalledWith(file);
			expect(Status(first.doc)).toBe("Compiling C# scripts…");
			first.form.AddToSelection("CObserved");
			expect(Status(first.doc)).toBe("CObserved added");

			compile = { server: 1, status: {
				state: "failed", revision: 1, completed: 1, successful: 0, error: "Probe.cs(1): error CS1029",
			} };
			catalog = { ...catalog, status: {
				...catalog.status, state: "failed", revision: 2, completed: 2, error: "Probe.ts(1): error TS1005",
			} };
			await vi.advanceTimersByTimeAsync(500);
			await flushPromises();
			const output = first.doc.Controller<{ Value: string; }>("PageConsole");
			await vi.waitFor(() => {
				expect(output.Value).toContain("Probe.cs(1): error CS1029");
				expect(output.Value).toContain("Probe.ts(1): error TS1005");
			});
			const rows = first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"];
			expect(rows).toContain("CObserved");
		} finally {
			first.unmount();
			vi.useRealTimers();
			vi.unstubAllGlobals();
		}
	});

	it("applies the prepared C# catalog before opening immediate Play", async () => {
		const read = vi.fn<() => Promise<import("../../../../CSEngine/Core/Source/Engine/Projects/ProjectScriptCatalogStatus").FGameScriptCatalogSnapshot | null>>();
		let finishPoll!: (value: null) => void;
		read.mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }));
		const managed = {
			Name: "Probe", FullName: "Game.Probe", DisplayName: null, ScriptAliases: [],
			Members: [], SourceLocations: [],
		};
		read.mockResolvedValue({
			server: 1,
			status: { state: "ready", revision: 1, completed: 1, successful: 1, entries: [], error: null },
			managed: { state: "ready", revision: 1, completed: 1, successful: 1, error: null,
				catalog: { AssemblyName: "Game", ModuleVersionId: "11111111-2222-4333-8444-555555555555",
					Components: [managed] } },
		});
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => "http://127.0.0.1:1234/",
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" } }),
			ReadGameScriptCatalog: read,
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
			const urls: unknown[] = [];
			const apply = first.form.UseProjectScriptCatalog.bind(first.form);
			const applyCatalog = vi.spyOn(first.form, "UseProjectScriptCatalog").mockImplementation((entries, components) => {
				urls.push(host.Properties["url"]);
				apply(entries, components);
			});
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			await first.form.Play();
			expect(applyCatalog).toHaveBeenCalledExactlyOnceWith([], [managed]);
			expect(urls).toEqual([""]);
			expect(host.Properties["url"]).toBe("http://127.0.0.1:1234/");
			finishPoll(null);
			await flushPromises();
			expect(applyCatalog).toHaveBeenCalledTimes(1);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("ignores a successfully resolved preview request after Stop invalidates it", async () => {
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => "http://127.0.0.1:1234/",
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			await flushPromises();
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
			let finish!: (url: string) => void;
			const prepare = vi.spyOn(first.form, "PrepareGamePreview").mockImplementation(
				() => new Promise<string>(resolve => { finish = resolve; }),
			);
			const play = first.form.Play();
			expect(prepare).toHaveBeenCalledOnce();
			first.form.Stop();
			finish("http://127.0.0.1:1234/");
			await play;
			expect(host.Properties["url"]).toBe("");
			expect(first.doc.Controller<{ Enabled: boolean; }>("BtnStop").Enabled).toBe(false);
			prepare.mockRestore();
		} finally {
			first.unmount();
			vi.unstubAllGlobals();
		}
	});

	it("starts and stops one game preview, including cancellation during startup", async () => {
		let finish!: (url: string) => void;
		const prepare = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: prepare,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.ShowTab("game");
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
			const play = first.form.Play();
			expect(first.doc.Controller<{ Enabled: boolean; }>("BtnStop").Enabled).toBe(true);
			first.form.Stop();
			finish("http://127.0.0.1:1234/");
			await play;
			expect(host.Properties["url"]).toBe("");
			const next = first.form.Play();
			finish("http://127.0.0.1:1234/");
			await next;
			expect(host.Properties["url"]).toBe("http://127.0.0.1:1234/");
			expect(first.doc.Controller<{ Enabled: boolean; }>("BtnPause").Enabled).toBe(false);
			first.form.Stop();
			expect(host.Properties["url"]).toBe("");
			prepare.mockResolvedValueOnce("https://example.com/");
			await first.form.Play();
			expect(host.Properties["url"]).toBe("");
			expect(Status(first.doc)).toContain("invalid address");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});
	it("keeps a replacement preview starting when a stopped launch rejects", async () => {
		let rejectStopped!: (error: Error) => void;
		let finishReplacement!: (url: string) => void;
		const prepare = vi.fn<(file: string) => Promise<string>>()
			.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectStopped = reject; }))
			.mockImplementationOnce(() => new Promise((resolve) => { finishReplacement = resolve; }));
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: prepare,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.ShowTab("game");
			const play = first.doc.Controller<{ Enabled: boolean; }>("BtnPlay");
			const stop = first.doc.Controller<{ Enabled: boolean; }>("BtnStop");
			const host = first.doc.Controller<{ Properties: { url: string; pauseRequest: unknown; }; }>("GameHost");

			const stopped = first.form.Play();
			await first.form.Play();
			expect(prepare).toHaveBeenCalledOnce();
			first.form.Pause();
			expect(host.Properties.pauseRequest).toBeNull();
			first.form.Stop();
			expect(play.Enabled).toBe(true);
			expect(stop.Enabled).toBe(false);

			const replacement = first.form.Play();
			expect(prepare).toHaveBeenCalledTimes(2);
			rejectStopped(new Error("The old server failed."));
			await stopped;
			expect(Status(first.doc)).toBe("Starting game preview...");
			expect(play.Enabled).toBe(false);
			expect(stop.Enabled).toBe(true);
			expect(host.Properties.url).toBe("");

			finishReplacement("http://127.0.0.1:4321/");
			await replacement;
			expect(host.Properties.url).toBe("http://127.0.0.1:4321/");
			first.form.Pause();
			expect(host.Properties.pauseRequest).toBeNull();
			expect(Status(first.doc)).toBe("Game");
			first.form.Stop();
			expect(host.Properties.url).toBe("");
			expect(play.Enabled).toBe(true);
			expect(stop.Enabled).toBe(false);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("accepts only the current map preview capture and reports capture failure", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const path = "Content/Moon.csemap";
			const text = JSON.stringify({ version: 1, id: "moon", name: "Moon", description: "", entities: [] });
			const other = "Content/Other.csemap";
			first.form.ShowProject("Moon", [path, other], [], "C:/Moon/Moon.cseproject");
			first.form.LoadSceneFile({ Path: path, Text: text, Entities: [] });
			type Widget = { Properties: Record<string, unknown>; Events: { Emit(name: string, value: unknown): void } };
			const viewport = first.doc.Controller<Widget>("ViewportHost");
			const inspector = first.doc.Controller<Widget>("InspectorPane");
			const capture = (request: unknown, image: string) => viewport.Events.Emit("mapCapture", { request, image });
			const preview = () => JSON.parse(String(inspector.Properties["mapPreview"]));
			inspector.Events.Emit("updateMapPreview", path);
			const request = Number(viewport.Properties["mapCaptureRequest"]);
			capture(request - 1, "data:image/png;base64,old");
			expect(inspector.Properties["mapPreview"]).toBe("");
			capture(request, "");
			expect(preview()).toMatchObject({ path, error: "The active viewport could not capture a preview." });
			inspector.Events.Emit("updateMapPreview", path);
			const image = "data:image/png;base64,new";
			const write = vi.fn(async () => new Response(null, { status: 204 }));
			vi.stubGlobal("fetch", write);
			capture(Number(viewport.Properties["mapCaptureRequest"]), image);
			inspector.Events.Emit("updateMapPreview", path);
			inspector.Events.Emit("captureFirstMapPreview", path);
			await flushPromises();
			expect(write).toHaveBeenCalledTimes(1);
			expect(write).toHaveBeenCalledWith(`/cse-map-preview?path=${encodeURIComponent(path)}`, expect.objectContaining({ method: "POST", body: image }));
			expect(preview()).toEqual({ path, image, stats: { entities: 0, components: 0 } });
			inspector.Events.Emit("updateMapPreview", "Content/Missing.csemap");
			expect(preview()).toMatchObject({ path, image });
			inspector.Events.Emit("updateMapPreview", other);
			expect(preview()).toEqual({ path: other, error: "Open this map in the Scene viewport before updating its preview." });

			viewport.Events.Emit("sceneCommand", "preset:Static Box");
			inspector.Events.Emit("updateMapPreview", path);
			capture(Number(viewport.Properties["mapCaptureRequest"]), image);
			await flushPromises();
			expect(preview()).toEqual({ path, image, stats: { entities: 1, components: 3 } });
			write.mockResolvedValueOnce(new Response(null, { status: 422 }));
			inspector.Events.Emit("updateMapPreview", path);
			capture(Number(viewport.Properties["mapCaptureRequest"]), "data:image/png;base64,failed");
			await flushPromises();
			expect(preview()).toMatchObject({ path, image, error: "The map preview could not be saved." });
			vi.stubGlobal("fetch", vi.fn(async (url: string) => {
				const selected = new URL(url, "http://localhost").searchParams.get("path");
				return selected === path
					? Response.json({ Path: path, Text: text, Entities: [], Preview: image })
					: Response.json({ Error: "Map unavailable" }, { status: 404 });
			}));
			const browser = first.doc.Controller<Widget>("BrowserList");
			browser.Events.Emit("inspectMap", path);
			await flushPromises();
			expect(preview()).toEqual({ path, image, stats: { entities: 1, components: 3 } });
			browser.Events.Emit("inspectMap", other);
			await flushPromises();
			expect(preview()).toEqual({ path: other, error: "Map unavailable" });
			inspector.Events.Emit("sceneCommand", "create");
			expect(preview()).toEqual({ path: other, error: "Map unavailable" });
			viewport.Events.Emit("sceneCommand", "unrecognized");
			expect(preview()).toEqual({ path: other, error: "Map unavailable" });
			viewport.Events.Emit("sceneCommand", "create");
			expect(inspector.Properties["mapPreview"]).toBe("");
			inspector.Events.Emit("updateMapPreview", other);
			expect(preview()).toEqual({ path: other, error: "Open this map in the Scene viewport before updating its preview." });
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("opens a map from the empty preview and ignores superseded captures and saves", async () => {
		const first = await Open(new KeepingBackend({}));
		const path = "Content/First.csemap";
		const other = "Content/Other.csemap";
		const file = { Path: path, Text: "{}", Entities: [] };
		const project = "C:/Moon/Moon.cseproject";
		type Widget = { Properties: Record<string, unknown>; Events: { Emit(name: string, value: unknown): void } };
		const pane = first.doc.Controller<Widget>("InspectorPane");
		const browser = first.doc.Controller<Widget>("BrowserList");
		const viewport = first.doc.Controller<Widget>("ViewportHost");
		const peek = () => pane.Properties["mapPreview"];
		const capture = (target: string) => pane.Events.Emit("captureFirstMapPreview", target);
		const captureResult = () => viewport.Events.Emit("mapCapture", {
			request: viewport.Properties["mapCaptureRequest"], image: "data:image/png;base64,image",
		});
		let finish!: (response: Response) => void;
		const waiting = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
		vi.stubGlobal("fetch", waiting);
		try {
			first.form.ShowProject("Moon", [path, other], [], project);
			capture("Content/Missing.csemap");
			capture("Source/legacy.ts");
			expect(waiting).not.toHaveBeenCalled();

			capture(path);
			const staleOpen = finish;
			browser.Events.Emit("inspectMap", other);
			staleOpen(Response.json(file));
			finish(Response.json({ ...file, Path: other }));
			await flushPromises();
			expect(peek()).toContain(other);
			expect(viewport.Properties["mapCaptureRequest"]).toBeFalsy();

			capture(path);
			finish(Response.json(file));
			await flushPromises();
			expect(viewport.Properties["mapCaptureRequest"]).toBeGreaterThan(0);
			captureResult();
			const staleSave = finish;
			browser.Events.Emit("inspectMap", other);
			finish(Response.json({ ...file, Path: other }));
			staleSave(new Response(null, { status: 204 }));
			await flushPromises();
			expect(peek()).toContain(other);

			capture(path);
			captureResult();
			first.form.ShowProject("Replacement", [path], [], "C:/Other/Other.cseproject");
			finish(new Response(null, { status: 204 }));
			await flushPromises();
			expect(peek()).toBe("");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps verified pose overlays and stable graph membership across motion, cancelling polling on dispose", async () => {
		const prepare = vi.fn(async () => "http://127.0.0.1:1234/");
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: prepare,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			const source = JSON.stringify({ version: 1, id: "moon", name: "Moon", description: "", entities: [{ name: "Lamp", localEntityId: "lamp", components: [] }] });
			const scene = ReadMapSceneSource(source);
			if ("Error" in scene) throw new Error(scene.Error);
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.LoadSceneFile({ Path: "Content/Moon.csemap", Text: source, Entities: scene.Entities });
			const host = first.doc.Controller<{
				Properties: { poseRequest: { id: number } | null; };
				Events: { Emit(name: string, value?: unknown): void; };
			}>("GameHost");
			const overlays = () => ["ViewportHost", "SceneMap", "GraphList"].map((name) =>
				first.doc.Controller<{ Properties: Record<string, string>; }>(name).Properties["livePoses"]);
			const pose = { sceneId: "moon", entities: [{ sourceIndex: 0, localEntityId: "lamp", pose: [2, 4, 3, 0, 0, 0, 1] }] };
			host.Events.Emit("previewReady");
			expect(host.Properties.poseRequest).toBeNull();
			await first.form.Play();
			host.Events.Emit("previewReady");
			const firstId = host.Properties.poseRequest!.id;
			expect(host.Properties.poseRequest).toEqual({ id: firstId, expectedSceneId: "moon" });
			host.Events.Emit("previewPoses", { id: firstId, snapshot: pose });
			const expected = JSON.stringify({ hideMissing: true, poses: [{ Name: "Lamp", Position: [2, 3, -4], Rotation: [0, 0, 0, 1] }] });
			const membership = JSON.stringify({ hideMissing: true, poses: [{ Name: "Lamp" }] });
			expect(overlays()).toEqual([expected, expected, membership]);
			const graph = first.doc.Controller<{ SetProp(key: string, value: string): void }>("GraphList");
			const publish = vi.spyOn(graph, "SetProp");
			vi.advanceTimersByTime(50);
			const moving = { ...pose, entities: [{ ...pose.entities[0]!, pose: [7, 8, 9, 0, 0, 0, 1] }] };
			host.Events.Emit("previewPoses", { id: host.Properties.poseRequest!.id, snapshot: moving });
			const moved = JSON.stringify({ hideMissing: true, poses: [{ Name: "Lamp", Position: [7, 9, -8], Rotation: [0, 0, 0, 1] }] });
			expect(overlays()).toEqual([moved, moved, membership]);
			expect(publish).not.toHaveBeenCalledWith("livePoses", expect.anything());
			publish.mockRestore();

			vi.advanceTimersByTime(50);
			const secondId = host.Properties.poseRequest!.id;
			expect(secondId).toBeGreaterThan(firstId);
			host.Events.Emit("previewPoses", { id: firstId, snapshot: { ...pose, sceneId: "wrong" } });
			expect(host.Properties.poseRequest?.id).toBe(secondId);
			expect(overlays()).toEqual([moved, moved, membership]);
			host.Events.Emit("previewPoses", { id: secondId, snapshot: null });
			expect(overlays()).toEqual([moved, moved, membership]);

			first.form.ShowTab("game");
			vi.advanceTimersByTime(50);
			const memberId = host.Properties.poseRequest!.id;
			expect(host.Properties.poseRequest).toEqual({ id: memberId, expectedSceneId: "moon", membershipOnly: true, knownMembershipRevision: "" });
			host.Events.Emit("previewPoses", { id: memberId, snapshot: { sceneId: "moon", membershipOnly: true, membershipRevision: "r1", entities: [{ sourceIndex: 0, localEntityId: "lamp" }] } });
			vi.advanceTimersByTime(50);
			const unchangedId = host.Properties.poseRequest!.id;
			expect(host.Properties.poseRequest).toEqual({ id: unchangedId, expectedSceneId: "moon", membershipOnly: true, knownMembershipRevision: "r1" });
			host.Events.Emit("previewPoses", { id: unchangedId, snapshot: { sceneId: "moon", membershipOnly: true, membershipRevision: "r1", membershipUnchanged: true, entities: [] } });
			expect(overlays()).toEqual([moved, moved, membership]);
			vi.advanceTimersByTime(50);
			const delayedId = host.Properties.poseRequest!.id;
			first.form.ShowTab("scene");
			host.Events.Emit("previewPoses", { id: delayedId, snapshot: { sceneId: "moon", membershipOnly: true, membershipRevision: "r2", entities: [] } });
			const empty = JSON.stringify({ hideMissing: true, poses: [] });
			expect(overlays()).toEqual([moved, moved, empty]);
			vi.advanceTimersByTime(50);
			const fullId = host.Properties.poseRequest!.id;
			expect(host.Properties.poseRequest).toEqual({ id: fullId, expectedSceneId: "moon" });
			host.Events.Emit("previewPoses", { id: memberId, snapshot: { sceneId: "moon", membershipOnly: true, entities: [] } });
			expect(host.Properties.poseRequest?.id).toBe(fullId);
			host.Events.Emit("previewPoses", { id: fullId, snapshot: pose });
			expect(overlays()).toEqual([expected, expected, membership]);

			vi.advanceTimersByTime(50);
			const restoreId = host.Properties.poseRequest!.id;
			host.Events.Emit("previewPoses", { id: restoreId, snapshot: pose });
			expect(overlays()).toEqual([expected, expected, membership]);
			vi.advanceTimersByTime(50);
			const invalidMembershipId = host.Properties.poseRequest!.id;
			host.Events.Emit("previewPoses", { id: invalidMembershipId, snapshot: { sceneId: "wrong", membershipOnly: true, entities: [] } });
			expect(overlays()).toEqual(["[]", "[]", "[]"]);
			vi.advanceTimersByTime(50);
			const mismatchId = host.Properties.poseRequest!.id;
			host.Events.Emit("previewPoses", { id: mismatchId, snapshot: { sceneId: "wrong", sceneMismatch: true, entities: [] } });
			expect(overlays()).toEqual(["[]", "[]", "[]"]);
			first.doc.Dispose();
			vi.advanceTimersByTime(50);
			expect(host.Properties.poseRequest).toBeNull();
		} finally {
			vi.useRealTimers();
			first.unmount();
			vi.unstubAllGlobals();
		}
	});

	it("ignores a preview launch that completes after document disposal", async () => {
		let finish!: (url: string) => void;
		const prepare = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: prepare,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			const host = first.doc.Controller<{ Properties: Record<string, unknown>; }>("GameHost");
			const playing = first.form.Play();
			expect(prepare).toHaveBeenCalledOnce();
			first.doc.Dispose();
			finish("http://127.0.0.1:1234/");
			await playing;
			expect(host.Properties["url"]).toBe("");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("tracks pause acknowledgements from the active frame and clears pending requests on stop", async () => {
		const origin = "http://127.0.0.1:1234";
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: async () => origin,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			first.form.ShowTab("game");
			const pause = first.doc.Controller<ButtonController>("BtnPause");
			const stop = first.doc.Controller<ButtonController>("BtnStop");
			const host = first.doc.Controller<{ Properties: { pauseRequest: { id: number; paused: boolean; } | null; }; }>("GameHost");
			const receive = (source: Window, data: unknown) => window.dispatchEvent(new MessageEvent("message", { source, origin, data }));
			const ready = { type: "cse-editor-preview-ready" };
			const reply = { type: "cse-editor-preview-result", ok: true };
			await first.form.Play();
			await flushPromises();
			const child = document.querySelector<HTMLIFrameElement>("[data-game-preview]")!.contentWindow!;
			const post = vi.spyOn(child, "postMessage");
			expect(pause.Enabled).toBe(false);
			receive(child, ready);
			expect(pause.Enabled).toBe(true);
			pause.PerformClick();
			const pendingPause = host.Properties.pauseRequest!;
			expect(pendingPause.paused).toBe(true);
			expect(pause.Enabled).toBe(false);
			expect(Status(first.doc)).toBe("Pausing game...");
			await flushPromises();
			expect(post).toHaveBeenCalledWith({ type: "cse-editor-preview-request", ...pendingPause }, origin);
			receive(window, { ...reply, id: pendingPause.id });
			expect(pause.Enabled).toBe(false);
			receive(child, { ...reply, id: pendingPause.id });
			expect(pause.Label).toBe("Resume");
			expect(Status(first.doc)).toBe("Game paused.");
			receive(child, { ...reply, id: pendingPause.id, ok: false });
			expect(pause.Label).toBe("Resume");
			expect(pause.Enabled).toBe(true);
			expect(Status(first.doc)).toBe("Game paused.");

			pause.PerformClick();
			const resume = host.Properties.pauseRequest!;
			expect(resume.paused).toBe(false);
			await flushPromises();
			receive(child, { ...reply, id: resume.id });
			expect(pause.Label).toBe("Pause");
			expect(Status(first.doc)).toBe("Game resumed.");

			pause.PerformClick();
			await flushPromises();
			vi.advanceTimersByTime(12000);
			await flushPromises();
			expect(host.Properties.pauseRequest).toBeNull();
			expect(pause.Enabled).toBe(false);
			expect(Status(first.doc)).toBe("Could not confirm the game state. Stop and reopen the preview.");

			stop.PerformClick();
			await flushPromises();
			expect(document.querySelector("[data-game-preview]")).toBeNull();
			await first.form.Play();
			await flushPromises();
			const next = document.querySelector<HTMLIFrameElement>("[data-game-preview]")!.contentWindow!;
			receive(next, ready);
			pause.PerformClick();
			const finalPause = host.Properties.pauseRequest!;
			await flushPromises();
			stop.PerformClick();
			const stoppedStatus = Status(first.doc);
			receive(next, { ...reply, id: finalPause.id, ok: false });
			expect(Status(first.doc)).toBe(stoppedStatus);
			expect(host.Properties.pauseRequest).toBeNull();
			await flushPromises();
			receive(next, { ...reply, id: finalPause.id });
			vi.advanceTimersByTime(12000);
			await flushPromises();
			expect(host.Properties.pauseRequest).toBeNull();
			expect(pause.Enabled).toBe(false);
			expect(Status(first.doc)).toBe(stoppedStatus);
		} finally {
			first.form.Stop();
			first.unmount();
			vi.useRealTimers();
			vi.unstubAllGlobals();
		}
	});

	it("prepares the current project's game through the desktop host and rejects stale results", async () => {
		const prepare = vi.fn(async (_file: string) => "http://127.0.0.1:1234/");
		vi.stubGlobal("cse", { projects: {
			PrepareGamePreview: prepare,
			ReadGameModuleReadiness: async () => ({ server: 1, status: { state: "ready" as const } }),
		} });
		const first = await Open(new KeepingBackend({}));
		try {
			await expect(first.form.PrepareGamePreview()).rejects.toThrow("Open a project");
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			await expect(first.form.PrepareGamePreview()).resolves.toBe("http://127.0.0.1:1234/");
			expect(prepare).toHaveBeenCalledWith("C:/Moon/Moon.cseproject");
			prepare.mockRejectedValueOnce(new Error("server failed"));
			await expect(first.form.PrepareGamePreview()).rejects.toThrow("server failed");
			let finish!: (url: string) => void;
			prepare.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
			const pending = first.form.PrepareGamePreview();
			first.form.ClearProject();
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			finish("http://127.0.0.1:1234/");
			await expect(pending).rejects.toThrow("project changed");
			first.form.ClearProject();
			await expect(first.form.PrepareGamePreview()).rejects.toThrow("Open a project");
			first.form.ShowProject("Moon", [], [], "C:/Moon/Moon.cseproject");
			vi.stubGlobal("cse", undefined);
			await expect(first.form.PrepareGamePreview()).rejects.toThrow("not available in this host");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});
	it("toggles project plugins live independently from palette pins and retains state after a write conflict", async () => {
		let stored: string | undefined;
		let conflict = false;
		vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
			if (!init) return new Response(stored);
			const body = JSON.parse(init.body as string) as { Path: string; Text: string; Expected?: string; };
			if (conflict || (url === "/cse-text" && body.Expected !== stored)) return Response.json({ Error: "The file changed on disk." }, { status: 409 });
			stored = body.Text; return Response.json({ Path: body.Path });
		}));
		const first = await Open(new KeepingBackend({ "Editor.ToolPalette.Hello": false }));
		try {
			await first.form.LoadProjectPlugins([]);
			first.form.SelectEntity("Lamp");
			const graph = first.doc.Controller("GraphList");
			expect(first.form.PluginOn("Hello")).toBe(true);
			expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(false);
			Click(first.doc, "tool-plugin-Hello");
			const detached = first.doc.Dialogs!.Open.at(-1)!.Document!;
			expect(detached.Closed).toBe(false);
			await first.form.SetPluginEnabled("Hello", false);
			await flushPromises();
			expect(detached.Closed).toBe(true);
			expect(first.form.PluginOn("Hello")).toBe(false);
			expect(JSON.parse(stored!).Enabled.Hello).toBe(false);
			await first.form.SetPluginEnabled("Hello", true);
			await first.form.SetPluginEnabled("Hello", true);
			expect(first.form.PluginOn("Hello")).toBe(true);
			expect(first.doc.Controller("GraphList")).toBe(graph);
			expect(first.form.PluginPinned("Hello")).toBe(false);
			expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(false);
			conflict = true;
			await expect(first.form.SetPluginEnabled("Hello", false)).rejects.toThrow("changed on disk");
			expect(first.form.PluginOn("Hello")).toBe(true);
			expect(JSON.parse(stored!).Enabled.Hello).toBe(true);
		} finally { first.unmount(); }
	});

	it("updates project plugins through Preferences without closing an unrelated tool window", async () => {
		const pluginPath = "Content/EditorPlugins.json";
		let stored = JSON.stringify({ FileVersion: 1, Enabled: { Hello: true } });
		const save = vi.fn(async (body: string) => {
			const request = JSON.parse(body) as { Path: string; Text: string; Expected: string; };
			expect(request.Path).toBe(pluginPath);
			expect(request.Expected).toBe(stored);
			stored = request.Text;
			return Response.json({ Path: request.Path });
		});
		vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
			if (url === "/cse-project.json") return Response.json({ Name: "Moon", Content: [pluginPath] });
			if (options?.method === "POST") return save(String(options.body));
			return new Response(stored);
		}));
		const first = await Open(new KeepingBackend({ "Editor.ToolPalette.Hello": false, "Editor.Workspace.Code": false }));
		try {
			first.form.OpenTool("code");
			const dialogs = first.doc.Dialogs!;
			const code = dialogs.Open.at(-1)!.Document!;
			expect(code.Controller("DetachedCode")).toBeDefined();
			first.form.OpenTool("plugin-Hello");
			expect(dialogs.Open.at(-1)!.Document).toBe(code);
			const preferences = first.form.OpenPreferences("Project").Document;
			await flushPromises();
			const plugins = preferences.Controller<{
				Properties: Record<string, unknown>;
				Events: { Emit(name: string, value: string): void; };
			}>("ProjectPlugins");
			expect(plugins.Properties["ready"]).toBe(true);
			expect(JSON.parse(String(plugins.Properties["value"]))).toEqual([
				expect.objectContaining({ Id: "Hello", Enabled: true }),
			]);
			plugins.Events.Emit("toggle", JSON.stringify({ Id: "Hello", Enabled: false }));
			await flushPromises();
			expect(save).toHaveBeenCalledOnce();
			expect(JSON.parse(stored).Enabled.Hello).toBe(false);
			expect(first.form.PluginOn("Hello")).toBe(false);
			expect(JSON.parse(String(plugins.Properties["value"]))[0]).toMatchObject({ Id: "Hello", Enabled: false });
			expect(code.Closed).toBe(false);
			preferences.Close();
			code.Close();
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps the replacement tool dialog when the earlier close resolves", async () => {
		const first = await Open(new KeepingBackend({ "Editor.Workspace.Code": false, "Editor.Workspace.Design": false }));
		try {
			const dialogs = first.doc.Dialogs!;
			first.form.OpenTool("code");
			const previous = dialogs.Open.at(-1)!.Document!;
			expect(previous.Close()).toBe(true);
			first.form.OpenTool("design");
			const current = dialogs.Open.at(-1)!.Document!;
			expect(current).not.toBe(previous);
			expect(current.Controller("DetachedDesigner")).toBeDefined();
			await flushPromises();
			first.form.OpenTool("code");
			expect(dialogs.Open.map((entry) => entry.Document)).toEqual([current]);
			expect(current.Close()).toBe(true);
			await flushPromises();
			first.form.OpenTool("code");
			const reopened = dialogs.Open.at(-1)!.Document!;
			expect(reopened.Controller("DetachedCode")).toBeDefined();
			expect(reopened.Close()).toBe(true);
			await flushPromises();
			expect(dialogs.Open).toHaveLength(0);
		} finally { first.unmount(); }
	});

	it("keeps a tool opened during earlier dialog disposal and ignores unknown tools", async () => {
		const first = await Open(new KeepingBackend({ "Editor.Workspace.Code": false, "Editor.Workspace.Design": false }));
		try {
			const dialogs = first.doc.Dialogs!;
			const openingStatus = Status(first.doc);
			first.form.OpenTool("missing-tool");
			expect(dialogs.Open).toHaveLength(0);
			expect(Status(first.doc)).toBe(openingStatus);

			first.form.OpenTool("code");
			const previous = dialogs.Open.at(-1)!.Document!;
			const dispose = previous.Dispose.bind(previous);
			vi.spyOn(previous, "Dispose").mockImplementationOnce(() => {
				dispose();
				first.form.OpenTool("design");
			});
			expect(previous.Close()).toBe(true);
			const current = dialogs.Open.at(-1)!.Document!;
			expect(current).not.toBe(previous);
			expect(current.Controller("DetachedDesigner")).toBeDefined();
			await flushPromises();

			first.form.OpenTool("missing-tool");
			first.form.OpenTool("code");
			expect(dialogs.Open.map((entry) => entry.Document)).toEqual([current]);
			expect(current.Close()).toBe(true);
			expect(dialogs.Open).toHaveLength(0);
		} finally { first.unmount(); }
	});

	it("returns to the editor when the active pinned plugin is disabled", async () => {
		const write = vi.fn(async (_url: string, options?: RequestInit) => {
			const request = JSON.parse(String(options?.body)) as { Path: string; Text: string; };
			return Response.json({ Path: request.Path });
		});
		vi.stubGlobal("fetch", write);
		const first = await Open(new KeepingBackend({ "Editor.ToolPalette.Hello": true }));
		try {
			await first.form.LoadProjectPlugins([]);
			const editor = first.doc.Controller<WindowController>("EditSpace");
			const workspace = first.doc.Controller<WindowController>("PluginSpace");
			const button = first.doc.Controller<ButtonController>("BtnPlugin");
			const surface = first.doc.Controller<{ Properties: Record<string, string>; }>("PluginSurface");
			Click(first.doc, "tool-plugin-Hello");
			expect(editor.Visible).toBe(false);
			expect(workspace.Visible).toBe(true);
			expect(button.IsDefault).toBe(true);
			await first.form.SetPluginEnabled("Hello", false);
			expect(editor.Visible).toBe(true);
			expect(workspace.Visible).toBe(false);
			expect(button.Visible).toBe(false);
			expect(surface.Properties["text"]).toBe("");
			expect(first.doc.Controller<MenuController>("Menu").Find("tool-plugin-Hello")?.Disabled).toBe(true);
			first.form.OpenTool("plugin-Hello");
			expect(Status(first.doc)).toBe("Enable Hello in Project Preferences.");
			expect(first.doc.Dialogs!.Open).toHaveLength(0);

			await first.form.SetPluginEnabled("Hello", true);
			expect(button.Visible).toBe(true);
			expect(editor.Visible).toBe(true);
			expect(workspace.Visible).toBe(false);
			expect(surface.Properties["text"]).toBe("Hello from the sample editor plugin.");
			expect(write.mock.calls.map(([url]) => url)).toEqual(["/cse-create", "/cse-text"]);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps tools available outside the palette and protects unsaved modal edits", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(menu.Items.map((item) => item.Id)).toEqual(["file", "edit", "view", "tools", "theme"]);
			expect(menu.Find("ws-code")).toBeUndefined();
			const preferences = first.form.OpenPreferences("Editor");
			preferences.Document.Controller<CheckBoxController>("PaletteCode").Checked = false;
			expect(await preferences.Save()).toBe(true);
			preferences.Document.Close();
			expect(first.doc.Controller<{ Visible: boolean; }>("BtnCode").Visible).toBe(false);
			Click(first.doc, "tool-code");
			const tool = first.doc.Dialogs!.Open.at(-1)!.Document!;
			expect(tool.Layout.Root.Children![0]!.Props["Title"]).toBe("Code");
			tool.Controller<{ Events: { Emit(name: string, value: boolean): void; }; }>("DetachedCode").Events.Emit("dirty", true);
			expect(tool.Close()).toBe(false);
			first.doc.Dialogs!.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.No);
			await flushPromises();
			expect(tool.Closed).toBe(false);
			tool.Close();
			first.doc.Dialogs!.Open.at(-1)!.MessageBox!.Choose(MessageBoxResult.Yes);
			await flushPromises();
			expect(tool.Closed).toBe(true);
			expect(first.doc.Controller<{ Visible: boolean; }>("BtnCode").Visible).toBe(false);
		} finally { first.unmount(); }
	});
	it("routes hidden Code and Designer workspaces to detached tools with the requested document", async () => {
		const fetchText = vi.fn(async (_url: string) => new Response("", { status: 404 }));
		vi.stubGlobal("fetch", fetchText);
		const first = await Open(new KeepingBackend({ "Editor.Workspace.Code": false, "Editor.Workspace.Design": false }));
		try {
			const dialogs = first.doc.Dialogs!;
			const props = (name: string) => dialogs.Open.at(-1)!.Document!.Controller<{ Properties: Record<string, unknown>; }>(name).Properties;
			const close = async () => {
				expect(dialogs.Open.at(-1)!.Document!.Close()).toBe(true);
				await flushPromises();
			};
			await first.form.OpenPath("Source/Light.ts");
			expect(props("DetachedCode")).toMatchObject({ path: "Source/Light.ts", shown: true });
			expect(first.doc.Controller<WindowController>("CodeSpace").Visible).toBe(false);
			await close();
			await first.form.OpenPath("Content/UI/Hud.ui.json");
			expect(props("DetachedDesigner")).toMatchObject({ path: "Content/UI/Hud.ui.json", shown: true, menuTarget: "" });
			expect(first.doc.Controller<WindowController>("DesignSpace").Visible).toBe(false);
			await close();
			Click(first.doc, "scene-text");
			expect(props("CodeSurface")).toMatchObject({ path: "Scene", language: "typescript", active: true });
			expect(props("CodeSurface")["text"]).toEqual(expect.any(String));
			await close();
			expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
			expect(fetchText.mock.calls.map(([url]) => url)).toEqual(["/cse-text?path=Source%2FLight.ts"]);
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("keeps scene text visible when an earlier source read completes", async () => {
		const first = await Open(new KeepingBackend({}));
		let finish!: (response: Response) => void;
		vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
		try {
			const opening = first.form.OpenPath("Source/Older.ts");
			Click(first.doc, "scene-text");
			const surface = first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface");
			expect(surface.Properties["path"]).toBe("Scene");
			const text = surface.Properties["text"];
			finish(new Response("export class Older {}"));
			await opening;
			expect(surface.Properties["path"]).toBe("Scene");
			expect(surface.Properties["text"]).toBe(text);
			expect(Status(first.doc)).toBe("Scene text");
		} finally { first.unmount(); vi.unstubAllGlobals(); }
	});

	it("saves the selected authored map, supports undo after save and protects unsaved changes when opening another file", async () => {
		const map = { version: 1, id: "fixture", name: "Fixture", description: "", entities: [] };
		const sources: Record<string, string> = {
			"Content/Maps/A.csemap": JSON.stringify({ ...map, entities: [{ name: "A", localEntityId: "a", position: [0, 1, 0], components: [] }] }),
			"Content/Maps/B.csemap": JSON.stringify(map),
		};
		const read = (path: string): FSceneFile => {
			const text = sources[path]!;
			const parsed = ReadMapSceneSource(text);
			if ("Error" in parsed) throw new Error(parsed.Error);
			return { Path: path, Text: text, Entities: parsed.Entities };
		};
		vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method === "POST") {
				const body = JSON.parse(init.body as string) as { Path: string; Expected: string; Entities: unknown; };
				if (body.Expected !== sources[body.Path]) return Response.json({ Error: "The file changed on disk." }, { status: 409 });
				const patch = PatchMapSceneSource(body.Expected, body.Entities);
				if ("Error" in patch) return Response.json(patch, { status: 422 });
				sources[body.Path] = patch.Text;
				return Response.json({ Path: body.Path, Text: patch.Text });
			}
			const path = new URL(url, "http://localhost").searchParams.get("path")!;
			return sources[path] ? Response.json(read(path)) : Response.json({ Error: "Missing scene" }, { status: 404 });
		}));
		const first = await Open(new KeepingBackend({}));
		try {
			await first.form.SaveScene();
			expect(Status(first.doc)).toBe("Open a scene before saving.");
			first.form.UseTypes([{ Name: "TestComponent", Language: "ts", Text: "class TestComponent extends Component {}" }]);
			await first.form.OpenPath("Content/Maps/A.csemap");
			expect(Status(first.doc)).toBe("Opened Content/Maps/A.csemap");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["catalog"]).toContain("TestComponent");
			first.form.EditField(JSON.stringify({ Declared: "Transform.Position/0", Text: "3" }));
			Click(first.doc, "save-code");
			await flushPromises();
			expect(JSON.parse(sources["Content/Maps/A.csemap"]!).entities[0].position).toEqual([3, 1, 0]);
			expect(JSON.parse(sources["Content/Maps/A.csemap"]!).entities[0].localEntityId).toBe("a");
			first.form.Undo();
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyS", ctrlKey: true, cancelable: true }));
			await flushPromises();
			expect(JSON.parse(sources["Content/Maps/A.csemap"]!).entities[0].position).toEqual([0, 1, 0]);
			await first.form.OpenScene("Content/Maps/Missing.csemap");
			expect(Status(first.doc)).toBe("Missing scene");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toBe('["A"]');
			first.form.EditField(JSON.stringify({ Declared: "Transform.Position/0", Text: "4" }));
			sources["Content/Maps/A.csemap"] += "\n// external";
			await first.form.SaveScene();
			expect(Status(first.doc)).toContain("changed on disk");
			const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
			await first.form.OpenScene("Content/Maps/B.csemap");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toBe('["A"]');
			confirm.mockReturnValue(true);
			await first.form.OpenScene("Content/Maps/B.csemap");
			expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toBe("[]");
			first.form.ClearProject();
			expect(Status(first.doc)).toBe("Open a project to begin.");
			expect(first.doc.Controller<MenuController>("Menu").Find("save-code")!.Disabled).toBe(true);
		} finally { first.form.OnDisposed(); first.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
	});

	it("keeps unsaved scene edits after a failed write and retries with the original source revision", async () => {
		const path = "Source/Scenes/A.ts";
		const source = 'Ent("A", [], { position: [0, 1, 0], localEntityId: "a" })';
		const parsed = ReadSceneSource(source);
		if ("Error" in parsed) throw new Error(parsed.Error);
		const first = await Open(new KeepingBackend({}));
		let rejectWrite!: (reason: Error) => void;
		const post = vi.fn(async (_url: string, _init?: RequestInit) => new Promise<Response>((_resolve, reject) => { rejectWrite = reject; }));
		vi.stubGlobal("fetch", post);
		try {
			first.form.LoadSceneFile({ Path: path, Text: source, Entities: parsed.Entities });
			first.form.EditField(JSON.stringify({ Declared: "Transform.Position/0", Text: "3" }));
			const saving = first.form.SaveScene();
			expect(Status(first.doc)).toBe("Saving scene...");
			await first.form.SaveScene();
			expect(Status(first.doc)).toBe("The scene is still saving.");
			expect(post).toHaveBeenCalledTimes(1);
			first.form.EditField(JSON.stringify({ Declared: "Transform.Position/0", Text: "4" }));
			rejectWrite(new Error("Connection lost."));
			await saving;
			expect(Status(first.doc)).toBe("The scene could not be saved. Your changes are still open.");

			const updated = source.replace("[0, 1, 0]", "[4, 1, 0]");
			post.mockResolvedValueOnce(Response.json({ Path: path, Text: updated }));
			await first.form.SaveScene();
			expect(post).toHaveBeenCalledTimes(2);
			const retry = JSON.parse(post.mock.calls[1]![1]!.body as string);
			expect(retry.Expected).toBe(source);
			expect(PatchSceneSource(source, retry.Entities)).toEqual({ Text: updated });
			expect(Status(first.doc)).toBe(`Saved ${path}`);
		} finally { first.form.OnDisposed(); first.unmount(); vi.unstubAllGlobals(); }
	});

	it("ignores stale scene loads and late save messages after the active document changes", async () => {
		const first = await Open(new KeepingBackend({}));
		const file: FSceneFile = { Path: "Source/Scenes/A.ts", Text: 'Ent("A", [])', Entities: [{ Name: "A", Components: [] }] };
		let finish!: (response: Response) => void;
		vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
		try {
			const opening = first.form.OpenScene("Source/Scenes/A.ts");
			first.form.ClearProject();
			finish(Response.json(file));
			await opening;
			expect(Status(first.doc)).toBe("Open a project to begin.");
			first.form.LoadSceneFile(file);
			const saving = first.form.SaveScene();
			first.form.ClearProject();
			finish(Response.json({ Path: file.Path, Text: file.Text }));
			await saving;
			expect(Status(first.doc)).toBe("Open a project to begin.");
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyA" }));
		} finally { first.form.OnDisposed(); first.unmount(); vi.unstubAllGlobals(); }
	});
	afterEach(() => {
		document.body.replaceChildren();
	});

	it("opens on Babylon dark, switches themes, and shows or hides a panel", async () => {
		expect(CraftDark).toBeGreaterThanOrEqual(0);
		const kept: Record<string, FJsonValue> = {
			"Editor.Layouts": ["bad", { Name: "Kept", Splits: { CenterSplit: [0.5, 0.4, 0.1] }, Hidden: ["InspectorWindow"], Console: false }],
			"Editor.Layout": "Kept",
		};
		const first = await Open(new KeepingBackend(kept));
		expect(ProgramLook()).toMatchObject({ Kit: EWinKit.Babylon, Tailwind: { Dark: true } });
		expect(first.doc.Controller<MenuController>("Menu").Find("open")!.Disabled).toBe(true);
		expect(first.doc.Controller<MenuController>("Menu").Find("theme")!.Items!.find((item) => item.Checked)!.Label).toBe("Babylon (dark)");
		expect(Status(first.doc)).toBe("Scene");
		expect(first.doc.Controller<MenuController>("Menu").Find("design-window")!.Disabled).toBe(true);
		first.form.OpenDesignerWindow();
		expect(Status(first.doc)).toBe("Open a UI document first.");
		first.form.Undo();
		expect(Status(first.doc)).toBe("Nothing to undo.");
		first.form.Redo();
		expect(Status(first.doc)).toBe("Nothing to redo.");
		expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
		expect(first.doc.Controller<WindowController>("WorkspaceBar").Visible).toBe(true);
		expect(first.doc.Controller<{ Visible: boolean; }>("PageConsole").Visible).toBe(false);
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlay").Visible).toBe(false);
		expect(first.doc.Controller<{ Visible: boolean; }>("PageContent").Visible).toBe(true);
		expect(first.doc.Controller<{ Visible: boolean; }>("PageSource").Visible).toBe(false);
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);

		for (const tab of BrowserTabs) {
			first.doc.Controller<{ Events: { Emit(name: string): void; }; }>(tab.Button).Events.Emit("click");
			expect(Status(first.doc)).toBe(tab.Label);
			expect(first.doc.Controller<{ Visible: boolean; }>(tab.Page).Visible).toBe(true);
			expect(first.doc.Controller<WindowController>("WorkWindow").Title).toBe("Preview");
		}

		for (const tab of WorkTabs) {
			first.doc.Controller<{ Events: { Emit(name: string): void; }; }>(tab.Button).Events.Emit("click");
			expect(Status(first.doc)).toBe(tab.Label);
			expect(first.doc.Controller<WindowController>("WorkWindow").Title).toBe(tab.Id === "scene" ? "Preview" : tab.Label);
		}
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlay").Visible).toBe(true);
		const press = (name: string) => first.doc.Controller<{ Events: { Emit(event: string): void; }; }>(name).Events.Emit("click");
		press("BtnPause");
		press("BtnStop");
		press("BtnPlay");
		expect(Status(first.doc)).toBe("Game preview is not available yet.");
		expect(first.doc.Controller<{ Label: string; }>("PageGame").Label).toBe("Game preview is not available yet.");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnScene").Events.Emit("click");
		expect(Status(first.doc)).toBe("Scene");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnEditor").Events.Emit("click");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnCode").Events.Emit("click");
		expect(Status(first.doc)).toBe("Code");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeHost").Properties["shown"]).toBe(true);
		expect(first.doc.Controller<MenuController>("Menu").Find("save-code")!.Disabled).toBe(false);
		Click(first.doc, "save-code");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeHost").Properties["saveRequest"]).toBe("1");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("CodeHost").Events.Emit("message", "Saved Source/Player.ts");
		expect(Status(first.doc)).toBe("Saved Source/Player.ts");
		expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(false);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnDesign").Events.Emit("click");
		expect(first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeSurface").Properties["active"]).toBe(false);
		expect(first.doc.Controller<WindowController>("DesignSpace").Visible).toBe(true);
		await TogglePalette(first.form, "Code");
		await TogglePalette(first.form, "Design");
		expect(first.doc.Controller<{ Visible: boolean; Label: string; }>("BtnPlugin").Visible).toBe(true);
		expect(first.doc.Controller<{ Visible: boolean; Label: string; }>("BtnPlugin").Label).toBe("Hello");
		expect(first.doc.Controller<WindowController>("WorkspaceBar").Visible).toBe(true);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnPlugin").Events.Emit("click");
		expect(Status(first.doc)).toBe("Hello");
		expect(first.doc.Controller<WindowController>("PluginSpace").Visible).toBe(true);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("PluginSurface").Properties["text"]).toContain("sample editor plugin");
		await TogglePalette(first.form, "Hello");
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(false);
		expect(first.doc.Controller<WindowController>("WorkspaceBar").Visible).toBe(false);
		expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
		expect(first.form.PluginOn("Hello")).toBe(true);
		await TogglePalette(first.form, "Hello");
		expect(first.form.PluginOn("Hello")).toBe(true);
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(true);
		first.form.LoadPlugins();
		expect(first.form.PluginOn("Hello")).toBe(true);
		expect(first.form.PluginOn("Nope")).toBe(false);
		first.form.PluginHost().RemoveTab("other");
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(true);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnEditor").Events.Emit("click");
		first.form.PluginHost().RemoveTab("hello");
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(false);
		first.form.PluginHost("Hello").AddTab({ Id: "hello", Label: "Hello", Text: "Hello from the sample editor plugin." });
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnMove").Events.Emit("click");
		expect(Status(first.doc)).toBe("Move");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnRotate").Events.Emit("click");
		expect(Status(first.doc)).toBe("Rotate");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnScale").Events.Emit("click");
		expect(Status(first.doc)).toBe("Scale");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnLocal").Events.Emit("click");
		expect(Status(first.doc)).toBe("Local");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnWorld").Events.Emit("click");
		expect(Status(first.doc)).toBe("World");
		first.form.SetTool("other");
		expect(Status(first.doc)).toBe("World");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("ViewportHost").Properties["tool"]).toBe("scale");
		first.form.SetTool("scale");
		expect(Status(first.doc)).toBe("Scale");
		first.form.SetTool("other");
		expect(Status(first.doc)).toBe("Scale");
		first.form.SetSpace("local");
		expect(Status(first.doc)).toBe("Local");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("ViewportHost").Properties["space"]).toBe("local");
		first.form.SetSpace("other");
		expect(Status(first.doc)).toBe("Local");
		first.form.SetTool("move");
		first.form.SetSpace("world");
		Click(first.doc, "scene-map");
		expect(first.doc.Controller<{ Properties: Record<string, boolean>; }>("SceneMap").Properties["shown"]).toBe(true);
		Click(first.doc, "scene-map");
		expect(first.doc.Controller<{ Properties: Record<string, boolean>; }>("SceneMap").Properties["shown"]).toBe(false);
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnPlugin").Events.Emit("click");
		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "plugin-Nope", Label: "Nope", Checked: true });
		await TogglePalette(first.form, "Hello");
		await TogglePalette(first.form, "Hello");
		expect(first.doc.Controller<{ Visible: boolean; }>("BtnPlugin").Visible).toBe(true);
		first.form.ShowWorkspace("code");
		expect(first.form.PluginOn("Hello")).toBe(true);
		await TogglePalette(first.form, "Code");
		expect(first.doc.Controller<WindowController>("WorkspaceBar").Visible).toBe(true);
		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "ws-edit", Label: "Editor", Checked: false });
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("BtnConsole").Events.Emit("click");
		expect(first.doc.Controller<{ Visible: boolean; }>("PageConsole").Visible).toBe(true);
		expect(Status(first.doc)).toBe("Console shown");
		first.form.ToggleConsole();
		expect(Status(first.doc)).toBe("Console hidden");
		Click(first.doc, "layout-save");
		expect(Status(first.doc)).toBe("Layout 2 saved");
		Click(first.doc, "layout-default");
		expect(Status(first.doc)).toBe("Default applied");
		first.form.ApplyLayout("missing");
		expect(Status(first.doc)).toBe("Default applied");
		Click(first.doc, "layout-Layout 2");

		const light = Themes.findIndex((theme) => theme.Label === "Craft (light)");
		Click(first.doc, `theme-${light}`);
		expect(ProgramLook().Tailwind?.Dark).toBe(false);
		await Application.Host.Settings.Flush();
		expect(kept["Editor.Theme"]).toBe("Craft (light)");
		expect(Status(first.doc)).toBe("Craft (light)");
		for (let index = 0; index < Themes.length; index++) Click(first.doc, `theme-${index}`);
		expect(ProgramLook().Kit).toBe(Themes.at(-1)!.Theme.Kit);

		Click(first.doc, "panel-GraphWindow");
		expect(first.doc.Controller<WindowController>("GraphWindow").Visible).toBe(false);
		expect(first.doc.Controller<MenuController>("Menu").Find("panel-GraphWindow")!.Checked).toBe(false);
		expect(Status(first.doc)).toBe("Graph hidden");
		Click(first.doc, "panel-GraphWindow");
		expect(first.doc.Controller<WindowController>("GraphWindow").Visible).toBe(true);
		expect(Status(first.doc)).toBe("Graph shown");

		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "theme-99", Label: "Missing" });
		first.doc.Controller<MenuController>("Menu").Events.Emit("invoke", { Id: "elsewhere", Label: "Elsewhere" });
		first.form.ShowTab("nope");
		first.form.ShowBrowser("nope");
		first.form.ShowWorkspace("nope");
		first.form.SelectEntity("missing");
		first.form.EditField("not json");
		first.form.EditField("{}");
		expect(Status(first.doc)).toBe("That field is not on this entity.");
		const graph = document.querySelector("[data-graph-list]") as HTMLElement;
		const key = async (name: string) => {
			graph.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
			await flushPromises();
		};
		await key("ArrowDown");
		expect(Status(first.doc)).toBe("Camera");
		await key("ArrowDown");
		expect(Status(first.doc)).toBe("Camera");
		await key("ArrowUp");
		expect(Status(first.doc)).toBe("Lamp");
		await key("ArrowUp");
		expect(Status(first.doc)).toBe("Lamp");
		await key("Enter");
		expect(Status(first.doc)).toBe("Lamp");
		await key("End");
		expect(Status(first.doc)).toBe("Camera");
		await key("End");
		expect(Status(first.doc)).toBe("Camera");
		await key("Home");
		expect(Status(first.doc)).toBe("Lamp");
		await key("Home");
		expect(Status(first.doc)).toBe("Lamp");
		await key("c");
		expect(Status(first.doc)).toBe("Camera");
		await key("c");
		expect(Status(first.doc)).toBe("Camera");
		await key("l");
		expect(Status(first.doc)).toBe("Lamp");
		await key("z");
		expect(Status(first.doc)).toBe("Lamp");
		await key("C");
		expect(Status(first.doc)).toBe("Camera");
		await key("l");
		expect(Status(first.doc)).toBe("Lamp");
		const map = document.querySelector("[data-scene-map]") as HTMLElement;
		const mapKey = async (name: string) => {
			map.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
			await flushPromises();
		};
		await mapKey("c");
		expect(Status(first.doc)).toBe("Camera");
		await mapKey("c");
		expect(Status(first.doc)).toBe("Camera");
		await mapKey("l");
		expect(Status(first.doc)).toBe("Lamp");
		await mapKey("z");
		expect(Status(first.doc)).toBe("Lamp");
		await key("Insert");
		expect(Status(first.doc)).toBe("Entity added");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Entity undone");
		await mapKey("Insert");
		expect(Status(first.doc)).toBe("Entity added");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Entity undone");
		const chord = async (target: HTMLElement, keyName = "d", shift = false) => {
			target.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, ctrlKey: true, shiftKey: shift, bubbles: true }));
			await flushPromises();
		};
		await chord(graph);
		expect(Status(first.doc)).toBe("Lamp 2 duplicated");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(graph, "y");
		expect(Status(first.doc)).toBe("Lamp 2 redone");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(map, "y");
		expect(Status(first.doc)).toBe("Lamp 2 redone");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(graph, "z", true);
		expect(Status(first.doc)).toBe("Lamp 2 redone");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(map);
		expect(Status(first.doc)).toBe("Lamp 2 duplicated");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		first.form.OrderSelection("0");
		expect(Status(first.doc)).toBe("That move is not a step.");
		await chord(graph, "ArrowDown");
		expect(Status(first.doc)).toBe("Lamp moved in the list");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toContain("\"Camera\",\"Lamp\"");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp undone");
		await chord(graph, "ArrowUp");
		expect(Status(first.doc)).toBe("Lamp stayed");
		await chord(map, "ArrowDown");
		expect(Status(first.doc)).toBe("Lamp moved in the list");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp undone");
		first.form.PasteEntity();
		expect(Status(first.doc)).toBe("Copy an entity first.");
		Click(first.doc, "copy-entity");
		expect(Status(first.doc)).toBe("Lamp copied");
		await chord(graph, "c");
		expect(Status(first.doc)).toBe("Lamp copied");
		expect(first.doc.Controller<MenuController>("Menu").Find("paste-entity")!.Disabled).toBe(false);
		Click(first.doc, "paste-entity");
		expect(Status(first.doc)).toBe("Lamp 2 pasted");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(map, "c");
		expect(Status(first.doc)).toBe("Lamp copied");
		await chord(graph, "v");
		expect(Status(first.doc)).toBe("Lamp 2 pasted");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		await chord(map, "v");
		expect(Status(first.doc)).toBe("Lamp 2 pasted");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		Click(first.doc, "cut-entity");
		expect(Status(first.doc)).toBe("Lamp cut");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp undone");
		await chord(graph, "x");
		expect(Status(first.doc)).toBe("Lamp cut");
		await chord(graph, "z");
		expect(Status(first.doc)).toBe("Lamp undone");
		await chord(map, "x");
		expect(Status(first.doc)).toBe("Lamp cut");
		await chord(map, "z");
		expect(Status(first.doc)).toBe("Lamp undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("GraphList").Events.Emit("select", "Camera");
		expect(Status(first.doc)).toBe("Camera");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "FixedCamera.Fov", Text: "40" }));
		expect(Status(first.doc)).toBe("Fov set to 40");
		expect(first.doc.Controller<MenuController>("Menu").Find("undo")!.Disabled).toBe(false);
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Fov undone");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"]).toContain("\"Text\":\"60\"");
		Click(first.doc, "redo");
		expect(Status(first.doc)).toBe("Fov redone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "MeshRenderer.note", Text: "x" }));
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("GraphList").Events.Emit("select", "Lamp");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "MeshRenderer.note", Text: "x" }));
		expect(Status(first.doc)).toContain("not on this entity");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "MeshRenderer.Color/r", Text: "0" }));
		expect(Status(first.doc)).toBe("Color.r set to 0");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Color.r undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("append", "MeshRenderer.Tags");
		expect(Status(first.doc)).toBe("Tags extended");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("drop", "MeshRenderer.Tags/0");
		expect(Status(first.doc)).toBe("Tags[0] removed");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Tags[0] undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "Entity.Name", Text: "Torch" }));
		expect(Status(first.doc)).toBe("Name set to Torch");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toContain("Torch");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["selected"]).toBe("Torch");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		expect(first.doc.Controller<MenuController>("Menu").Find("duplicate-entity")!.Disabled).toBe(false);
		Click(first.doc, "add-entity");
		expect(Status(first.doc)).toBe("Entity added");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["selected"]).toBe("Entity");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Entity undone");
		Click(first.doc, "duplicate-entity");
		expect(Status(first.doc)).toBe("Lamp 2 duplicated");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["selected"]).toBe("Lamp 2");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("\"X\":1");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp 2 undone");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("GraphList").Events.Emit("delete");
		expect(Status(first.doc)).toBe("Lamp deleted");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("SceneMap").Events.Emit("delete");
		expect(Status(first.doc)).toBe("Lamp deleted");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		expect(first.doc.Controller<MenuController>("Menu").Find("delete-entity")!.Disabled).toBe(false);
		Click(first.doc, "delete-entity");
		expect(Status(first.doc)).toBe("Lamp deleted");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).not.toContain("Lamp");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "Transform.Position/0", Text: "5" }));
		expect(Status(first.doc)).toBe("Position.x set to 5");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("\"X\":5");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "Transform.Rotation/1", Text: "no" }));
		expect(Status(first.doc)).toBe("Rotation.y needs a number.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "Transform.Rotation/1", Text: "90" }));
		expect(Status(first.doc)).toBe("Rotation.y set to 90");
		first.doc.Controller<{ Events: { Emit(name: string): void; }; }>("InspectorPane").Events.Emit("reset");
		expect(Status(first.doc)).toBe("Transform reset");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		Click(first.doc, "scene-text");
		expect(Status(first.doc)).toBe("Scene text");
		expect(first.doc.Controller<WindowController>("CodeSpace").Visible).toBe(true);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["path"]).toBe("Scene");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("position: [5, 1, 0]");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lamp undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("BrowserList").Events.Emit("open", "Content/Meshes/Lamp.mesh");
		expect(Status(first.doc)).toBe("Content/Meshes/Lamp.mesh");
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async () => ({ ok: true, text: async () => "export class Lamp {}" })) as unknown as typeof fetch;
		await first.form.OpenPath("Source/Lamp.ts");
		expect(first.doc.Controller<WindowController>("CodeSpace").Visible).toBe(true);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["path"]).toBe("Source/Lamp.ts");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["text"]).toContain("Lamp");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["language"]).toBe("typescript");
		expect(Status(first.doc)).toBe("Source/Lamp.ts");
		globalThis.fetch = (async () => ({ ok: true, text: async () => "class Lamp : Component {}" })) as unknown as typeof fetch;
		await first.form.OpenCode("Source/Lamp.cs");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["language"]).toBe("plaintext");
		globalThis.fetch = (async () => ({ ok: true, text: async () => "contract CoinHunt {}" })) as unknown as typeof fetch;
		await first.form.OpenPath("Source/Contracts/CoinHunt.contract");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["language"]).toBe("plaintext");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["path"]).toBe("Source/Contracts/CoinHunt.contract");
		globalThis.fetch = (async () => ({ ok: true, text: async () => "{\"a\":1}" })) as unknown as typeof fetch;
		await first.form.OpenPath("Content/Input/CoinHunt.input.json");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("CodeSurface").Properties["language"]).toBe("json");
		globalThis.fetch = (async () => ({ ok: false, text: async () => "" })) as unknown as typeof fetch;
		await first.form.OpenCode("Source/Missing.ts");
		expect(Status(first.doc)).toBe("That file could not be opened.");
		globalThis.fetch = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
		await first.form.OpenCode("Source/Offline.ts");
		expect(Status(first.doc)).toBe("That file could not be opened.");
		globalThis.fetch = realFetch;
		await TogglePalette(first.form, "Design");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("BrowserList").Events.Emit("open", "Content/UI/Menu.ui.json");
		expect(first.doc.Controller<WindowController>("DesignSpace").Visible).toBe(true);
		expect(Status(first.doc)).toBe("UI Designer");
		first.form.ShowProject("", [], []);
		expect(Status(first.doc)).toBe("UI Designer");
		first.form.ShowProject("CH", ["Content/A.mesh"], ["Source/A.ts"]);
		expect(Status(first.doc)).toBe("CH");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("BrowserList").Properties["content"]).toContain("Content/A.mesh");
		first.form.UseScene([]);
		expect(Status(first.doc)).toBe("CH");
		first.form.UseScene(["Floor", "Player"]);
		expect(Status(first.doc)).toBe("Floor");
		expect(first.doc.Controller<MenuController>("Menu").Find("undo")!.Disabled).toBe(true);
		expect(first.doc.Controller<MenuController>("Menu").Find("redo")!.Disabled).toBe(true);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toContain("Player");
		first.form.UseOutline([]);
		expect(Status(first.doc)).toBe("Scene is empty.");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList").Properties["names"]).toBe("[]");
		first.form.UseOutline([
			{ Name: "Lift", Position: [2, 1.6, -9], Components: [{ Kind: "comp", Type: "MeshRenderer" }, { Kind: "csharp", Type: "StreakTracker" }] },
			{ Name: "Marker", Components: [] },
		]);
		expect(Status(first.doc)).toBe("Lift");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"]).toContain("StreakTracker");
		first.form.UseTypes([]);
		expect(Status(first.doc)).toBe("Lift");
		first.form.UseTypes([{
			Name: "StreakTracker",
			Language: "csharp",
			Text: "class StreakTracker : Component {\n  [Expose]\n  public int StreakSeconds = 3;\n  private int _streak;\n}",
		}]);
		const rows = first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"];
		expect(rows).toContain("StreakSeconds");
		first.form.UseOutline([
			{
				Name: "Lift",
				Position: [2, 1.6, -9],
				Components: [{ Kind: "comp", Type: "MeshRenderer", Props: { On: true } }],
			},
			{ Name: "Marker", Components: [] },
		]);
		first.form.UseTypes([{
			Name: "MeshRenderer",
			Language: "ts",
			Text: "class MeshRenderer extends Component {\n  @Expose\n  public On = true\n}",
		}]);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"]).toContain("\"Kind\":\"bool\"");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("edit", JSON.stringify({ Declared: "MeshRenderer.On", Text: "false" }));
		expect(Status(first.doc)).toBe("On set to false");
		first.form.UseTypes([{
			Name: "StreakTracker",
			Language: "csharp",
			Text: "class StreakTracker : Component {\n  [Expose]\n  public int StreakSeconds = 3;\n  private int _streak;\n}",
		}]);
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["catalog"]).toContain("StreakTracker");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("add", "Nope");
		expect(Status(first.doc)).toContain("does not inherit");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("GraphList").Events.Emit("drop", "Notes.txt");
		expect(Status(first.doc)).toBe("That file is not a component script.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("GraphList").Events.Emit("drop", "Source/Missing.cs");
		expect(Status(first.doc)).toContain("does not inherit");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("GraphList").Events.Emit("drop", "Source/StreakTracker.ts");
		expect(Status(first.doc)).toBe("StreakTracker added");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("StreakTracker undone");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("drop", "Source/StreakTracker.ts");
		expect(Status(first.doc)).toBe("StreakTracker added");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("remove", "StreakTracker");
		expect(Status(first.doc)).toBe("StreakTracker removed");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("StreakTracker undone");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("InspectorPane").Properties["rows"]).toContain("\"Removable\":true");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("InspectorPane").Events.Emit("remove", "Nope");
		expect(Status(first.doc)).toBe("That component is not on this entity.");
		expect(rows).not.toContain("_streak");
		expect(rows).toContain("Position.x");
		expect(rows).toContain("1.6");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("Lift");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("select", "Marker");
		expect(Status(first.doc)).toBe("Marker");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("move", "not json");
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.form.MoveEntity(JSON.stringify({ Name: 1, X: "a", Y: false }));
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.form.MoveEntity(JSON.stringify({ Name: "", X: 1, Y: 1 }));
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("move", JSON.stringify({ Name: "Marker", X: 1, Y: 1 }));
		expect(Status(first.doc)).toBe("That entity has no position.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("move", JSON.stringify({ Name: "Lift", X: 3, Y: 4 }));
		expect(Status(first.doc)).toBe("Lift moved");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("nudge", "not json");
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.form.Nudge(JSON.stringify({ Axis: "z", Delta: 1 }));
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.form.Nudge(JSON.stringify({ Axis: "x", Delta: Number.NaN }));
		expect(Status(first.doc)).toBe("That position is not a number.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("select", "Marker");
		first.form.Nudge(JSON.stringify({ Axis: "x", Delta: 1 }));
		expect(Status(first.doc)).toBe("That entity has no position.");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("select", "Lift");
		first.doc.Controller<{ Events: { Emit(name: string, value: string): void; }; }>("SceneMap").Events.Emit("nudge", JSON.stringify({ Axis: "x", Delta: 1 }));
		expect(Status(first.doc)).toBe("Lift moved");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("\"X\":4");
		first.form.Nudge(JSON.stringify({ Axis: "y", Delta: 1 }));
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("\"Z\":-5");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lift undone");
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lift undone");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("3");
		first.form.MoveEntity(JSON.stringify({ Name: "Lift", X: 3, Y: 4 }));
		expect(first.doc.Controller<MenuController>("Menu").Find("undo")!.Disabled).toBe(false);
		Click(first.doc, "undo");
		expect(Status(first.doc)).toBe("Lift undone");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("SceneMap").Properties["marks"]).toContain("2");
		Click(first.doc, "redo");
		expect(Status(first.doc)).toBe("Lift redone");
		first.form.Undo();
		expect(Status(first.doc)).toBe("Lift undone");
		globalThis.fetch = (async () => ({ ok: false, text: async () => "" })) as unknown as typeof fetch;
		await first.form.OpenPath("Content/UI/Menu.ui.json");
		globalThis.fetch = (async () => ({ ok: true, text: async () => JSON.stringify({ Name: 1 }) })) as unknown as typeof fetch;
		await first.form.OpenPath("Content/UI/Menu.ui.json");
		globalThis.fetch = (async () => ({ ok: true, text: async () => JSON.stringify({
			Format: 1, Name: "Hud", Script: "",
			Root: { Name: "Root", Type: "canvas", X: 0, Y: 0, Width: 200, Height: 100, Props: {}, Children: [{ Name: "Menu", Type: "label", X: 0, Y: 0, Width: 40, Height: 16, Props: { Text: "Menu" } }, { Name: "" }] },
		}) })) as unknown as typeof fetch;
		await first.form.OpenPath("Content/UI/Hud.ui.json");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("DesignPreview").Properties["title"]).toBe("Hud");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("DesignPreview").Properties["widgets"]).toContain("Menu");
		expect(first.doc.Controller<{ Properties: Record<string, string>; }>("DesignPreview").Properties["layout"]).toContain("\"Name\":\"Hud\"");
		expect(first.doc.Controller<MenuController>("Menu").Find("design-window")!.Disabled).toBe(false);
		const realOpen = window.open;
		window.open = (() => ({})) as unknown as typeof window.open;
		Click(first.doc, "design-window");
		expect(Status(first.doc)).toBe("Designer window opened");
		window.open = (() => null) as unknown as typeof window.open;
		first.form.OpenDesignerWindow();
		expect(Status(first.doc)).toBe("The designer window was blocked.");
		window.open = realOpen;
		await first.form.ApplyDesignQuery("");
		await first.form.ApplyDesignQuery("?design=Content/UI/Hud.ui.json");
		expect(Status(first.doc)).toBe("Hud");
		Click(first.doc, `theme-${Themes.length - 1}`);
		expect(first.doc.Controller<MenuController>("Menu").Find("design-window")!.Disabled).toBe(false);
		globalThis.fetch = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
		await first.form.OpenPath("Content/UI/Hud.ui.json");
		globalThis.fetch = realFetch;
		await Application.Host.Settings.Flush();
		first.unmount();

		const last = Themes.length - 1;
		const second = await Open(new KeepingBackend(kept));
		expect(ProgramLook().Kit).toBe(Themes[last]!.Theme.Kit);
		expect(second.doc.Controller<MenuController>("Menu").Find(`theme-${last}`)!.Checked).toBe(true);
		second.unmount();
		const third = await Open(new KeepingBackend({ "Editor.Layouts": "nope" }));
		expect(Status(third.doc)).toBe("Scene");
		third.unmount();
	}, 20000);

	it("dispatches configured scene shortcuts without intercepting editable or modal input", async () => {
		const keymap = JSON.stringify({ duplicate: { Primary: "Ctrl+D", Secondary: "Ctrl+Shift+K" } });
		const first = await Open(new KeepingBackend({ "Editor.Keymap": keymap }));
		const key = (options: KeyboardEventInit, target: EventTarget = window) => {
			const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
			target.dispatchEvent(event);
			return event;
		};
		try {
			first.form.LoadSceneFile({ Path: "Source/Scenes/Hall.ts", Text: "", Entities: [{ Name: "Lamp", Components: [] }] });
			const graph = first.doc.Controller<{ Properties: Record<string, string>; }>("GraphList");
			const names = () => JSON.parse(graph.Properties["names"]!);
			const duplicate = { code: "KeyK", key: "л", ctrlKey: true, shiftKey: true };
			const fields = [document.createElement("input"), document.createElement("textarea"), document.createElement("div")];
			Object.defineProperty(fields[2], "isContentEditable", { value: true });
			for (const field of fields) {
				document.body.append(field);
				try { expect(key(duplicate, field).defaultPrevented).toBe(false); }
				finally { field.remove(); }
			}
			const dialog = first.form.OpenPreferences("Editor");
			expect(key(duplicate).defaultPrevented).toBe(false);
			dialog.Document.Close();
			await flushPromises();
			const consumed = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...duplicate });
			consumed.preventDefault();
			window.dispatchEvent(consumed);
			expect(names()).toEqual(["Lamp"]);

			expect(key(duplicate).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp", "Lamp 2"]);
			expect(key({ code: "KeyZ", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp"]);
			expect(key({ code: "KeyY", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp", "Lamp 2"]);
			expect(key({ code: "KeyC", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(names()).toHaveLength(2);
			expect(key({ code: "KeyX", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp"]);
			expect(key({ code: "KeyV", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp", "Lamp 2"]);
			expect(key({ code: "Delete" }).defaultPrevented).toBe(true);
			expect(names()).toEqual(["Lamp"]);

			first.form.ShowWorkspace("code");
			const code = first.doc.Controller<{ Properties: Record<string, unknown>; }>("CodeHost");
			const previous = code.Properties["saveRequest"];
			expect(key({ code: "KeyS", ctrlKey: true }).defaultPrevented).toBe(true);
			expect(code.Properties["saveRequest"]).not.toBe(previous);
			expect(key({ code: "KeyB" }).defaultPrevented).toBe(false);
		} finally { first.unmount(); }
	});

	it("only mounts the content browser pin while the drawer is open", async () => {
		vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
		const first = await Open(new KeepingBackend({}));
		const summon = () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true, cancelable: true }));
		const pin = () => document.querySelector<HTMLButtonElement>(".editor-browser-pin");
		const fold = () => document.querySelector<HTMLButtonElement>(".editor-browser-fold");
		try {
			const panel = first.doc.Controller<WindowController>("ContentWindow");
			panel.SetVisible(false);
			summon();
			summon();
			expect(panel.Visible).toBe(false);
			panel.SetVisible(true);
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			expect(fold()).not.toBeNull();
			expect(pin()).toBeNull();

			first.form.ShowWorkspace("code");
			summon();
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-over-tool")).toBe(true);
			expect(pin()).not.toBeNull();
			first.doc.Controller<WindowController>("EditSpace").SetVisible(false);
			pin()!.click();
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
			expect(first.doc.Controller<WindowController>("CodeSpace").Visible).toBe(false);
			expect(panel.Visible).toBe(true);
			expect(fold()).not.toBeNull();
			expect(pin()).toBeNull();

			panel.SetVisible(false);
			panel.SetVisible(true);
			fold()!.click();
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			expect(fold()).toBeNull();
			expect(panel.Visible).toBe(false);
			summon();
			expect(panel.Visible).toBe(true);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-drawer")).toBe(false);

			panel.SetVisible(false);
			summon();
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			expect(pin()).not.toBeNull();
			panel.SetVisible(false);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-drawer")).toBe(false);
			expect(pin()).toBeNull();

			first.form.ShowWorkspace("code");
			summon();
			expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(true);
			summon();
			expect(first.doc.Controller<WindowController>("EditSpace").Visible).toBe(false);
			expect(first.doc.Controller<WindowController>("CodeSpace").Visible).toBe(true);
		} finally { first.unmount(); vi.useRealTimers(); }
	});

	it("cancels pending content browser titlebar work when the document is disposed", async () => {
		vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
		const first = await Open(new KeepingBackend({}));
		const titlebar = () => document.querySelector('[data-name="ContentWindow"] .win-window__titlebar');
		try {
			expect(titlebar()).not.toBeNull();
			expect(titlebar()?.querySelector(".editor-browser-fold")).toBeNull();
			first.doc.Dispose();
			await vi.advanceTimersByTimeAsync(32);
			expect(titlebar()).not.toBeNull();
			expect(titlebar()?.querySelector(".editor-browser-fold, .editor-browser-pin")).toBeNull();
		} finally { first.unmount(); vi.useRealTimers(); }
	});

	it("keeps disposed lighting sessions retired during project cleanup", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			first.form.ShowProject("Lit", [], [], "C:/Lit/Lit.cseproject", { EngineModules: ["BakedLighting"] });
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(menu.Find("continuous-lighting")).toBeDefined();
			first.doc.Dispose();
			first.form.ClearProject();
			expect(menu.Find("continuous-lighting")).toBeUndefined();
		} finally {
			first.unmount();
		}
	});

	it("waits for a missing Content Browser titlebar and mounts one drawer pin", async () => {
		vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
		const first = await Open(new KeepingBackend({}));
		const select = document.querySelector.bind(document);
		const titlebar = '[data-name="ContentWindow"] .win-window__titlebar';
		let titlebarMounted = false;
		const query = vi.spyOn(document, "querySelector").mockImplementation((selector) =>
			selector === titlebar && !titlebarMounted ? null : select(selector));
		const pin = () => select<HTMLButtonElement>(".editor-browser-pin");
		try {
			await vi.advanceTimersByTimeAsync(112);
			expect(select(".editor-browser-fold")).toBeNull();

			first.form.ShowWorkspace("code");
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true, cancelable: true }));
			await vi.advanceTimersByTimeAsync(112);
			expect(pin()).toBeNull();

			titlebarMounted = true;
			first.form.ShowWorkspace("edit");
			await flushPromises();
			await vi.advanceTimersByTimeAsync(32);
			const mounted = pin();
			expect(mounted).not.toBeNull();

			first.form.ShowWorkspace("edit");
			await vi.advanceTimersByTimeAsync(32);
			expect(pin()).toBe(mounted);
		} finally {
			query.mockRestore();
			first.unmount();
			vi.useRealTimers();
		}
	});

	it("restores editor preferences and summons a closed content browser", async () => {
		const saved: Record<string, FJsonValue> = {};
		const first = await Open(new KeepingBackend(saved));
		try {
			const preferences = first.form.OpenPreferences("Editor");
			const font = preferences.Document.Controller<SpinnerController>("FontSize");
			const original = font.Value;
			font.SetValue(original + 1);
			preferences.Document.Controller<ButtonController>("ResetPreferences").PerformClick();
			expect(font.Value).toBe(original);
			const scale = preferences.Document.Controller<SpinnerController>("UiScale");
			const keymap = preferences.Document.Controller<import("@cse/ui").ProjectComponentController>("KeymapPanel");
			scale.SetValue(110);
			const bindings = JSON.stringify({ save: { Primary: "Ctrl+S", Secondary: "Ctrl+Shift+S" } });
			keymap.Events.Emit("change", bindings);
			preferences.Document.Controller<ButtonController>("SavePreferences").PerformClick();
			await vi.waitFor(() => expect(saved["Editor.Keymap"]).toBe(bindings));
			expect(saved["Editor.UiScale"]).toBe(110);
			scale.SetValue(120);
			const save = new KeyboardEvent("keydown", { code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true });
			window.dispatchEvent(save);
			expect(save.defaultPrevented).toBe(true);
			await vi.waitFor(() => expect(saved["Editor.UiScale"]).toBe(120));
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
			preferences.Document.Close();
			const panel = first.doc.Controller<WindowController>("ContentWindow");
			expect(panel.Visible).toBe(true);
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, altKey: true, bubbles: true }));
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, shiftKey: true, bubbles: true }));
			expect(panel.Visible).toBe(true);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-drawer")).toBe(false);
			panel.SetVisible(false);
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
			expect(panel.Visible).toBe(true);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-drawer")).toBe(true);
			for (const field of [document.createElement("input"), document.createElement("textarea")]) {
				document.body.append(field);
				field.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
				field.remove();
			}
			const editable = document.createElement("div");
			Object.defineProperty(editable, "isContentEditable", { get: () => true });
			document.body.append(editable);
			editable.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
			editable.remove();
			expect(panel.Visible).toBe(true);
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", ctrlKey: true, bubbles: true }));
			panel.SetVisible(true);
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			(document.querySelector(".editor-browser-fold") as HTMLButtonElement).click();
			await flushPromises();
			expect(panel.Visible).toBe(false);
			const tab = document.querySelector("[data-name='BtnContentBrowser']");
			expect(tab?.previousElementSibling?.getAttribute("data-name")).toBe("BtnConsole");
			expect((tab as HTMLElement).style.display).not.toBe("none");
			first.doc.Controller<ButtonController>("BtnContentBrowser").PerformClick();
			expect(panel.Visible).toBe(true);
			panel.SetVisible(false);
			expect(document.querySelector(".win-root")?.classList.contains("editor-browser-drawer")).toBe(false);
		} finally { first.unmount(); }
	});
	it("shows refused component changes in the Inspector and clears the notice on a valid edit or selection", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const text = JSON.stringify({ version: 1, id: "dependency", name: "Dependency", description: "", entities: [
				{ localEntityId: "body", name: "Body", components: [
					{ type: "MeshRenderer", props: { Preset: "Box" } },
					{ type: "StaticBody", props: { CollisionMode: "Convex", CollisionRenderer: 0 } },
				] },
				{ localEntityId: "empty", name: "Empty", components: [] },
			] });
			const scene = ReadMapSceneSource(text);
			if ("Error" in scene) throw new Error(scene.Error);
			first.form.LoadSceneFile({ Path: "Content/Dependency.csemap", Text: text, Entities: scene.Entities });
			const pane = first.doc.Controller<{ Properties: Record<string, string>; Events: { Emit(name: string, value: unknown): void } }>("InspectorPane");
			const notice = () => document.querySelector("[data-inspector-notice]");
			const before = pane.Properties["rows"];
			pane.Events.Emit("transformPresence", false);
			await flushPromises();
			expect(notice()?.textContent).toContain("MeshRenderer requires Transform.");
			expect(pane.Properties["rows"]).toBe(before);
			expect(first.doc.Controller<MenuController>("Menu").Find("undo")!.Disabled).toBe(true);
			pane.Events.Emit("remove", "MeshRenderer");
			await flushPromises();
			expect(notice()?.textContent).toContain("StaticBody requires its collision renderer.");
			expect(pane.Properties["rows"]).toBe(before);
			pane.Events.Emit("remove", "StaticBody");
			await flushPromises();
			expect(notice()).toBeNull();
			pane.Events.Emit("remove", "Nope");
			await flushPromises();
			expect(notice()?.textContent).toContain("That component is not on this entity.");
			first.doc.Controller<{ Events: { Emit(name: string, value: string): void } }>("GraphList").Events.Emit("select", "Empty");
			await flushPromises();
			expect(notice()).toBeNull();
			pane.Events.Emit("add", "Unknown");
			await flushPromises();
			expect(notice()?.textContent).toContain("does not inherit");
		} finally { first.unmount(); }
	});

	it("toggles docked Inspector visibility and restores it from a saved layout", async () => {
		const first = await Open(new KeepingBackend({}));
		try {
			const panel = first.doc.Controller<WindowController>("InspectorWindow");
			const menu = first.doc.Controller<MenuController>("Menu");
			expect(panel.Visible).toBe(true);
			expect(panel.Closed).toBe(false);

			const requestClose = vi.spyOn(panel, "RequestClose");
			Click(first.doc, "panel-InspectorWindow");
			expect(requestClose).not.toHaveBeenCalled();
			expect(panel.Visible).toBe(false);
			expect(panel.Closed).toBe(false);
			expect(menu.Find("panel-InspectorWindow")!.Checked).toBe(false);

			first.form.SaveLayout();
			Click(first.doc, "panel-InspectorWindow");
			expect(panel.Visible).toBe(true);
			expect(menu.Find("panel-InspectorWindow")!.Checked).toBe(true);

			first.form.ApplyLayout("Layout 1");
			expect(panel.Visible).toBe(false);
			expect(menu.Find("panel-InspectorWindow")!.Checked).toBe(false);
			first.form.ApplyLayout("Default");
			expect(panel.Visible).toBe(true);
			expect(menu.Find("panel-InspectorWindow")!.Checked).toBe(true);
		} finally { first.unmount(); }
	});

});
