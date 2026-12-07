// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreDirectory, EditorDirectory, EngineRoot, TemplatesDirectory } from "../Source/Main/EnginePaths";
import { DesignerChannels, ProjectChannels, SolutionChannels, RegisterDesignerIpc, RegisterProjectIpc, type IpcResult } from "../Source/Main/Ipc";
import { ProjectsService } from "../Source/Main/ProjectsService";

const Templates = resolve(__dirname, "../../../../Templates");
let sandbox = "";
let exceptionListeners: Set<NodeJS.UncaughtExceptionListener>;
beforeEach(() => {
	sandbox = mkdtempSync(join(tmpdir(), "cse-desktop-"));
	exceptionListeners = new Set(process.listeners("uncaughtException"));
});
afterEach(() => {
	// Each test boots the main module in this process, while Electron normally
	// owns the file logger for the lifetime of a single main process.
	for (const listener of process.listeners("uncaughtException")) {
		if (!exceptionListeners.has(listener)) process.off("uncaughtException", listener);
	}
	rmSync(sandbox, { recursive: true, force: true });
});
const Service = () => new ProjectsService({ Registry: join(sandbox, "Projects.json"), TemplatesDirectory: Templates, Home: "/home/anton" });

describe("where a packaged tool finds the engine", () => {
	it("uses the original Programs folder, not Electron's unpack directory", () => {
		const binaries = join(sandbox, "CSEngine", "Binaries");
		expect(EngineRoot({ Packaged: false, Binaries: binaries, Executable: join(binaries, "Programs", "ProjectManager.exe") }))
			.toBe(join(sandbox, "CSEngine"));
		const programs = join(sandbox, "CSEngine", "Binaries", "Programs");
		expect(EngineRoot({ Packaged: true, Binaries: join(sandbox, "tmp", "unpack"), PortableDirectory: programs, Executable: join(sandbox, "tmp", "unpack", "ProjectManager.exe") }))
			.toBe(join(sandbox, "CSEngine"));
		expect(EngineRoot({ Packaged: true, Binaries: binaries, AppImage: join(programs, "ProjectManager.AppImage"), Executable: join(sandbox, "squash", "ProjectManager") }))
			.toBe(join(sandbox, "CSEngine"));
		expect(EngineRoot({ Packaged: true, Binaries: binaries, Executable: join(programs, "UIDesigner.exe"), Override: join(sandbox, "Elsewhere") }))
			.toBe(join(sandbox, "Elsewhere"));
		expect(TemplatesDirectory(join(sandbox, "CSEngine"))).toBe(join(sandbox, "Templates"));
		expect(CoreDirectory(join(sandbox, "CSEngine"))).toBe(join(sandbox, "CSEngine", "Core"));
		expect(EditorDirectory(join(sandbox, "CSEngine"))).toBe(join(sandbox, "CSEditor", "Programs", "Editor"));
	});
});

describe("ProjectsService: the engine's registry and templates, for the project browser", () => {
	it("registers an existing descriptor and rejects wrong, missing and damaged files", () => {
		const service = Service();
		const { File } = service.Create({ Template: "Blank", Name: "Existing", Location: sandbox });
		service.Remove(File);
		expect(service.Register(File)).toEqual({ File, Name: "Existing" });
		expect(service.List()).toMatchObject([{ File, Name: "Existing", Exists: true }]);
		service.Register(File);
		expect(service.List()).toHaveLength(1);
		expect(() => service.Register(join(sandbox, "wrong.txt"))).toThrow("is not a .cseproject");
		expect(() => service.Register(join(sandbox, "missing.cseproject"))).toThrow("does not exist");
		writeFileSync(File, "not JSON");
		expect(() => service.Register(File)).toThrow();
	});
	it("lists the templates (with their genres) and nothing registered at first; new projects go to ~/CSE Projects", () => {
		const service = Service();
		expect(service.Templates().map((t) => [t.Name, t.Genre])).toEqual(expect.arrayContaining([["Blank", "Blank"], ["CoinHunt", "Collectathon"], ["TopDown", "TopDown"]]));
		expect(service.List()).toEqual([]);
		expect(service.DefaultLocation()).toBe(join("/home/anton", "CSE Projects"));
		expect(new ProjectsService({ Registry: "r", TemplatesDirectory: Templates }).DefaultLocation()).toContain("CSE Projects");
	});

	it("creates a project from a template on disk and registers it; a known name is taken; removing forgets it (the files stay)", () => {
		const service = Service();
		expect(service.NameProblem("Moonrise")).toBeNull();
		const { File } = service.Create({ Template: "CoinHunt", Name: "Moonrise", Location: sandbox });
		expect(File).toBe(join(sandbox, "Moonrise", "Moonrise.cseproject"));
		expect(JSON.parse(readFileSync(File, "utf8"))).toMatchObject({ Name: "Moonrise", Template: "CoinHunt", Genre: "Collectathon" });
		expect(service.List()).toMatchObject([{ Name: "Moonrise", File, Template: "CoinHunt", Genre: "Collectathon", Exists: true }]);
		expect(service.NameProblem("Moonrise")).toBe("There is a project called Moonrise already");
		expect(service.NameProblem("bad name")).not.toBeNull();
		expect(() => service.Create({ Template: "Nope", Name: "Other", Location: sandbox })).toThrow('There is no template "Nope"');
		service.Remove(File);
		expect([service.List(), service.Exists(File), existsSync(File)]).toEqual([[], true, true]);
	});
});

describe("the project browser's IPC", () => {
	function Wire() {
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const shell = { PickFolder: vi.fn(async () => "/picked"), PickProjectFile: vi.fn(async () => null), OpenInDesigner: vi.fn(async () => undefined), OpenInEditor: vi.fn(async () => undefined) };
		RegisterProjectIpc({ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } }, Service(), shell);
		const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(null, ...args);
		return { handlers, shell, call };
	}

	it("running and building go to the runner; without one they say they are not available", async () => {
		const runner = { Availability: vi.fn(() => ({ dev: true })), Run: vi.fn(async () => undefined), PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/"), Build: vi.fn(async () => ({ Directory: "/out" })) };
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const shell = { PickFolder: vi.fn(async () => null), PickProjectFile: vi.fn(async () => null), OpenInDesigner: vi.fn(async () => undefined), OpenInEditor: vi.fn(async () => undefined) };
		RegisterProjectIpc(
			{ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } },
			Service(), shell, runner as never, (_event, file) => file === "/m.cseproject",
		);
		expect(await handlers.get(ProjectChannels.RunModes)!(null, "/m.cseproject")).toEqual({ ok: true, value: { dev: true } });
		expect(await handlers.get(ProjectChannels.Run)!(null, "/m.cseproject", "dev")).toEqual({ ok: true, value: undefined });
		expect(await handlers.get(ProjectChannels.PrepareGamePreview)!(null, "/m.cseproject")).toEqual({ ok: true, value: "http://127.0.0.1:1234/" });
		expect(runner.PrepareGamePreview).toHaveBeenCalledWith("/m.cseproject");
		runner.PrepareGamePreview.mockRejectedValueOnce(new Error("preview failed"));
		expect(await handlers.get(ProjectChannels.PrepareGamePreview)!(null, "/m.cseproject")).toEqual({ ok: false, error: "preview failed" });
		expect(await handlers.get(ProjectChannels.Build)!(null, "/m.cseproject", "Web", "Prod")).toEqual({ ok: true, value: { Directory: "/out" } });
		expect(runner.Run).toHaveBeenCalledWith("/m.cseproject", "dev");
		expect(runner.Build).toHaveBeenCalledWith("/m.cseproject", "Web", "Prod");
		const { call } = Wire();
		expect(await call(ProjectChannels.Run, "/m.cseproject", "dev")).toEqual({ ok: false, error: "Running and building projects is not available here" });
		expect(await call(ProjectChannels.PrepareGamePreview, "/m.cseproject")).toEqual({ ok: false, error: "Not the project's editor." });
	});

	it("prepares the game preview only for an authorized editor page", async () => {
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const shell = { PickFolder: vi.fn(async () => null), PickProjectFile: vi.fn(async () => null), OpenInDesigner: vi.fn(async () => undefined), OpenInEditor: vi.fn(async () => undefined) };
		const runner = { PrepareGamePreview: vi.fn(async () => "http://127.0.0.1:1234/") };
		const trusted = {};
		const unguarded = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		RegisterProjectIpc(
			{ handle: (channel: string, handler: never) => { unguarded.set(channel, handler); } },
			Service(), shell, runner as never,
		);
		expect(await unguarded.get(ProjectChannels.PrepareGamePreview)!({}, "/Moon.cseproject")).toEqual({
			ok: false, error: "Not the project's editor.",
		});
		expect(runner.PrepareGamePreview).not.toHaveBeenCalled();
		RegisterProjectIpc(
			{ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } },
			Service(), shell, runner as never,
			(event, file) => event === trusted && file === "/Moon.cseproject",
		);
		const prepare = handlers.get(ProjectChannels.PrepareGamePreview)!;
		expect(await prepare({}, "/Moon.cseproject")).toEqual({
			ok: false, error: "Not the project's editor.",
		});
		expect(runner.PrepareGamePreview).not.toHaveBeenCalled();
		expect(await prepare(trusted, "/Moon.cseproject")).toEqual({
			ok: true, value: "http://127.0.0.1:1234/",
		});
		expect(runner.PrepareGamePreview).toHaveBeenCalledExactlyOnceWith(
			"/Moon.cseproject",
		);
	});

	it.each(["ReadGameCompileStatus", "ReadGameScriptCatalog", "ReadGameModuleReadiness", "RetryGameModulePreparation"] as const)("reads %s only for an authorized editor and never forwards an arbitrary URL", async method => {
		const { shell, call } = Wire();
		expect(await call(ProjectChannels[method], "/Moon.cseproject")).toEqual({ ok: false, error: "Not the project's editor." });
		const snapshot = { server: 7, status: { state: "building", revision: 1, completed: 0, successful: 0, error: null } };
		const read = vi.fn(async (_file: string) => snapshot);
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const trusted = {};
		RegisterProjectIpc({ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } }, Service(), shell, { [method]: read } as never,
			(event, file) => event === trusted && file === "/Moon.cseproject");
		const handler = handlers.get(ProjectChannels[method])!;
		for (const [event, file] of [[{}, "/Moon.cseproject"], [trusted, "/Sun.cseproject"], [trusted, null], [trusted, "http://127.0.0.1:9999/"]]) {
			expect(await handler(event, file)).toEqual({ ok: false, error: "Not the project's editor." });
		}
		expect(read).not.toHaveBeenCalled();
		expect(await handler(trusted, "/Moon.cseproject")).toEqual({ ok: true, value: snapshot });
		expect(read.mock.calls[0]).toEqual(["/Moon.cseproject"]);
	});

	it("opens and ends log sessions only for the owning editor and revokes them on renderer lifecycle events", async () => {
		const { shell } = Wire();
		const file = "/Moon.cseproject";
		const sender = Object.assign(new EventEmitter(), { id: 17 });
		const trusted = { sender };
		const begin = vi.fn(async () => "preview-session");
		const end = vi.fn(async () => undefined);
		const revoke = vi.fn();
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		RegisterProjectIpc({ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } }, Service(), shell, {
			BeginGamePreviewLog: begin, EndGamePreviewLog: end, CloseGamePreviewLogWindow: revoke,
		} as never, (event, candidate) => event === trusted && candidate === file);
		const open = handlers.get(ProjectChannels.BeginGamePreviewLog)!;
		const close = handlers.get(ProjectChannels.EndGamePreviewLog)!;
		for (const handler of [open, close]) {
			for (const [event, candidate] of [[{}, file], [trusted, "/Sun.cseproject"], [trusted, null]]) {
				expect(await handler(event, candidate)).toEqual({ ok: false, error: "Not the project's editor." });
			}
		}
		expect(begin).not.toHaveBeenCalled();
		expect(end).not.toHaveBeenCalled();
		expect(sender.eventNames()).toEqual([]);
		for (let attempt = 0; attempt < 2; attempt++) {
			expect(await open(trusted, file)).toEqual({ ok: true, value: "preview-session" });
		}
		expect(begin.mock.calls).toEqual([[file, 17], [file, 17]]);
		expect(await close(trusted, file)).toEqual({ ok: true, value: undefined });
		expect(end.mock.calls).toEqual([[file, 17]]);
		for (const event of ["did-navigate", "render-process-gone", "destroyed"]) {
			expect(sender.listenerCount(event)).toBe(1);
			sender.emit(event);
		}
		expect(revoke.mock.calls).toEqual([[17], [17], [17]]);
		expect(sender.listenerCount("destroyed")).toBe(0);
	});

	it("reads project logs only for an authorized editor and rejects a bad cursor", async () => {
		const { shell } = Wire();
		const snapshot = { server: 7, records: [] as const };
		const read = vi.fn(async (_file: string, _after: number) => snapshot);
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const trusted = {};
		RegisterProjectIpc({ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } }, Service(), shell, { ReadProjectLogs: read } as never,
			(event, file) => event === trusted && file === "/Moon.cseproject");
		const handler = handlers.get(ProjectChannels.ReadProjectLogs)!;
		expect(await handler({}, "/Moon.cseproject")).toEqual({ ok: false, error: "Not the project's editor." });
		expect(await handler(trusted, null)).toEqual({ ok: false, error: "Not the project's editor." });
		expect(read).not.toHaveBeenCalled();
		for (const after of [-1, 1.5, "0"]) {
			expect(await handler(trusted, "/Moon.cseproject", after)).toEqual({ ok: false, error: "The project log response is invalid." });
		}
		expect(read).not.toHaveBeenCalled();
		expect(await handler(trusted, "/Moon.cseproject")).toEqual({ ok: true, value: snapshot });
		expect(read.mock.calls[0]).toEqual(["/Moon.cseproject", 0]);
		expect(await handler(trusted, "/Moon.cseproject", 4)).toEqual({ ok: true, value: snapshot });
		expect(read.mock.calls[1]).toEqual(["/Moon.cseproject", 4]);
	});

	it("answers every channel with its value, and a failure with its message", async () => {
		const { handlers, shell, call } = Wire();
		expect([...handlers.keys()]).toEqual(Object.values(ProjectChannels));
		expect(await call(ProjectChannels.List)).toEqual({ ok: true, value: [] });
		expect(((await call(ProjectChannels.Templates)) as { value: unknown[]; }).value.length).toBeGreaterThan(3);
		expect(await call(ProjectChannels.NameProblem, "Fine")).toEqual({ ok: true, value: null });
		expect(await call(ProjectChannels.DefaultLocation)).toEqual({ ok: true, value: join("/home/anton", "CSE Projects") });
		expect(await call(ProjectChannels.PickFolder)).toEqual({ ok: true, value: "/picked" });
		expect(await call(ProjectChannels.PickProjectFile)).toEqual({ ok: true, value: null });
		const created = await call(ProjectChannels.Create, { Template: "Blank", Name: "Ball", Location: sandbox });
		expect(created).toEqual({ ok: true, value: { File: join(sandbox, "Ball", "Ball.cseproject") } });
		expect(await call(ProjectChannels.Register, join(sandbox, "Ball", "Ball.cseproject"))).toEqual({ ok: true, value: { File: join(sandbox, "Ball", "Ball.cseproject"), Name: "Ball" } });
		expect(await call(ProjectChannels.Create, { Template: "Blank", Name: "Ball", Location: sandbox })).toEqual({ ok: false, error: `${join(sandbox, "Ball")} already exists` });
		expect(await call(ProjectChannels.OpenInDesigner, "/x.cseproject")).toEqual({ ok: true, value: undefined });
		expect(shell.OpenInDesigner).toHaveBeenCalledWith("/x.cseproject");
		expect(await call(ProjectChannels.OpenInEditor, "/x.cseproject")).toEqual({ ok: true, value: undefined });
		expect(shell.OpenInEditor).toHaveBeenCalledWith("/x.cseproject");
		expect(await call(ProjectChannels.Remove, join(sandbox, "Ball", "Ball.cseproject"))).toEqual({ ok: true, value: undefined });
	});
});

describe("the preload: what the pages may call", () => {
	it("puts the project calls on window.cse; a failure in the main process comes back as an Error with its message", async () => {
		const exposed: Record<string, { projects: Record<string, (...args: unknown[]) => Promise<unknown>>; }> = {};
		const invoke = vi.fn(async (channel: string) => (channel === ProjectChannels.Create ? { ok: false, error: "it exists" } : { ok: true, value: channel }));
		const on = vi.fn();
		vi.doMock("electron", () => ({ contextBridge: { exposeInMainWorld: (key: string, api: never) => { exposed[key] = api; } }, ipcRenderer: { invoke, on } }));
		await import("../Source/Preload/Preload");
		const projects = exposed["cse"]!.projects;
		expect(Object.keys(projects)).toEqual(["List", "Templates", "NameProblem", "DefaultLocation", "PickFolder", "Create", "Remove", "PickProjectFile", "Register", "OpenInDesigner", "OpenInEditor", "RunModes", "Run", "PrepareGamePreview", "BeginGamePreviewLog", "EndGamePreviewLog", "ReadGameCompileStatus", "ReadGameScriptCatalog", "ReadGameModuleReadiness", "RetryGameModulePreparation", "ReadProjectLogs", "Build"]);
		const designer = (exposed["cse"] as unknown as { designer: Record<string, (...args: unknown[]) => Promise<unknown>>; }).designer;
		const seen: unknown[] = [];
		for (const [name, call] of Object.entries(designer)) {
			if (name === "OnPlayerLayout") {
				call((payload: unknown) => { seen.push(payload); });
				continue;
			}
			await call("/p.cseproject", "Hud", "Menus");
		}
		on.mock.calls[0]![1](null, "layout");
		expect(seen).toEqual(["layout"]);
		expect(invoke.mock.calls.map((c) => c[0]).filter((channel) => (Object.values(DesignerChannels) as string[]).includes(channel))).toEqual(Object.values(DesignerChannels));
		expect(invoke).toHaveBeenCalledWith(DesignerChannels.Read, "/p.cseproject", "Hud");
		invoke.mockClear();
		for (const [name, call] of Object.entries(projects)) {
			if (name === "Create") continue;
			await call("arg");
		}
		expect(invoke.mock.calls.map((c) => c[0])).toEqual(Object.values(ProjectChannels).filter((c) => c !== ProjectChannels.Create));
		expect(invoke).toHaveBeenCalledWith(ProjectChannels.NameProblem, "arg");
		expect(invoke).toHaveBeenCalledWith(ProjectChannels.BeginGamePreviewLog, "arg");
		expect(invoke).toHaveBeenCalledWith(ProjectChannels.EndGamePreviewLog, "arg");
		await expect(projects["Create"]!({ Name: "X" })).rejects.toThrow("it exists");
		vi.doUnmock("electron");
	});
});

function FakeElectron(picked: { canceled: boolean; filePaths: string[]; }) {
		const windows: {
			title: string; url: string; width: number; height: number; preload: string; isolated: boolean;
			events: Map<string, () => void>; executeJavaScript: ReturnType<typeof vi.fn>;
		}[] = [];
		const views: { url: string; bounds: unknown; visible: boolean; sent: unknown[]; loaded: Map<string, () => void>; closed: boolean; close: ReturnType<typeof vi.fn>; }[] = [];
		const instances: unknown[] = [];
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const appEvents = new Map<string, () => void>();
		const ipcEvents = new EventEmitter();
		let ready: () => void = () => undefined;
		const electron = {
			app: {
				whenReady: () => new Promise<void>((resolve) => { ready = resolve; }), on: (name: string, handler: () => void) => appEvents.set(name, handler), quit: vi.fn(),
				isPackaged: false, exit: vi.fn(), setPath: vi.fn(),
				getPath: (name: string) => name === "exe" ? join(sandbox, "ProjectManager.exe") : join(sandbox, name),
			},
			BrowserWindow: class {
				public static fromWebContents(sender: unknown): InstanceType<typeof this> | null {
					return sender === null ? null : (instances[0] ?? null) as InstanceType<typeof this> | null;
				}
				public getBounds(): {x:number;y:number;width:number;height:number} { return {x:10,y:10,width:900,height:620}; }
				public isFullScreen(): boolean { return false; }
				public isMaximized(): boolean { return false; }
				public readonly id = 1;
				public readonly contentView = { addChildView: vi.fn() };
				public constructor(options: { title: string; width: number; height: number; webPreferences: { preload: string; contextIsolation: boolean; }; }) {
					const events = new Map<string, () => void>();
					const executeJavaScript = vi.fn(async () => true);
					windows.push({ title: options.title, url: "", width: options.width, height: options.height, preload: options.webPreferences.preload, isolated: options.webPreferences.contextIsolation, events, executeJavaScript });
					this.webContents = { once: (event: string, handler: () => void) => events.set(event, handler), executeJavaScript };
					this.events = events;
					instances.push(this);
				}
				public readonly webContents: { once: (event: string, handler: () => void) => void; executeJavaScript: ReturnType<typeof vi.fn>; };
				public readonly events: Map<string, () => void>;
				public once(event: string, handler: () => void): void { this.events.set(event, handler); }
				public on(event: string, handler: () => void): void { this.events.set(event, handler); }
				public setMenuBarVisibility(): void { /* no menu bar */ }
				public loadURL(url: string): Promise<void> { windows.at(-1)!.url = url; return Promise.resolve(); }
			},
			WebContentsView: class {
				public readonly webContents: { once: (event: string, handler: () => void) => void; loadURL: (url: string) => Promise<void>; send: (channel: string, payload: unknown) => void; close: () => void; };
				public constructor() {
					const view = { url: "", bounds: null as unknown, visible: false, sent: [] as unknown[], loaded: new Map<string, () => void>(), closed: false, close: vi.fn() };
					view.close.mockImplementation(() => { view.closed = true; });
					views.push(view);
					this.webContents = {
						once: (event: string, handler: () => void) => view.loaded.set(event, handler),
						loadURL: async (url: string) => { view.url = url; },
						send: (_channel: string, payload: unknown) => { view.sent.push(payload); },
						close: () => view.close(),
					};
					this.setBounds = (bounds: unknown) => { view.bounds = bounds; };
					this.setVisible = (visible: boolean) => { view.visible = visible; };
				}
				public setBounds: (bounds: unknown) => void;
				public setVisible: (visible: boolean) => void;
			},
			screen: { getDisplayMatching: () => ({ bounds: {x:0,y:0,width:1920,height:1080}, workArea: {x:0,y:0,width:1920,height:1040} }) },
			Menu: { setApplicationMenu: () => undefined },
			ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler), on: ipcEvents.on.bind(ipcEvents) },
			dialog: { showOpenDialog: vi.fn(async () => picked) },
			shell: { openExternal: vi.fn(async () => undefined), trashItem: vi.fn(async () => undefined) },
		};
		return { electron, windows, views, handlers, appEvents, ipcEvents, ready: () => ready() };
}

describe("the main process", () => {
	it("wires owned editor pages to their real HTTP compile status and keeps Program and failed game preparation independent", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		vi.stubEnv("CSE_EDITOR_URL", "");
		vi.stubEnv("CSE_EDITOR_PROJECT", undefined);
		vi.stubEnv("CSE_EDITOR_DESCRIPTOR", undefined);
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		const servers: Server[] = [];
		const games: string[] = [];
		const released: string[] = [];
		const failure = "Fixture game preparation failed";
		const moon = join(sandbox, "Moon.cseproject");
		const broken = join(sandbox, "Broken.cseproject");
		const tool = join(sandbox, "Tool.cseproject");
		writeFileSync(moon, JSON.stringify({ Name: "Moon" }));
		writeFileSync(broken, JSON.stringify({ Name: "Broken" }));
		writeFileSync(tool, JSON.stringify({ Name: "Tool", Kind: "Program" }));
		const snapshot = { state: "ready", revision: 1, completed: 1, successful: 1, error: null };
		vi.doMock("electron", () => fake.electron);
		vi.doMock("../Source/Main/ProjectToolchain", async importOriginal => ({
			...await importOriginal<typeof import("../Source/Main/ProjectToolchain")>(),
			SpawnProjectProcess: (_command: string, args: string[], options: { env: Record<string, string>; }) => {
				const project = options.env["CSE_PROJECT"];
				const isGame = options.env["CSE_EDITOR_PROJECT"] === undefined || options.env["CSE_EDITOR_DESCRIPTOR"] === undefined;
				const game = isGame ? project : undefined;
				const child = Object.assign(new EventEmitter(), { exitCode: null as number | null, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
				if (game) games.push(game);
				if (game === broken) {
					queueMicrotask(() => child.emit("error", new Error(failure)));
					return child;
				}
				const server = createServer((request, response) => {
					if (request.url === "/__cse/scripts-status" || request.url === "/__cse/script-catalog") {
						response.setHeader("Content-Type", "application/json");
						response.end(JSON.stringify(request.url === "/__cse/script-catalog" ? {
							status: { ...snapshot, entries: [{ Name: "CMoon", File: join(sandbox, "Source", "Moon.ts"), Export: "CMoon", Module: "Moon", Text: "export class CMoon extends CComponent {}" }] },
							managed: { state: "absent", revision: 0, completed: 0, successful: 0, error: null, catalog: null },
						} : snapshot));
					} else response.end("dev");
				});
				servers.push(server);
				const port = Number(args[args.indexOf("--port") + 1]);
				child.kill = () => {
					if (game) released.push(game);
					server.closeAllConnections();
					server.close();
					child.exitCode = 0;
					child.emit("exit", 0);
					return true;
				};
				server.listen(port, "127.0.0.1", () => child.stdout.emit("data", "Local: http://127.0.0.1:" + port + "/\n"));
				return child;
			},
		}));
		try {
			vi.resetModules();
			await import("../Source/Main/Main");
			const open = fake.handlers.get(ProjectChannels.OpenInEditor)!;
			const read = fake.handlers.get(ProjectChannels.ReadGameCompileStatus)!;
			const readCatalog = fake.handlers.get(ProjectChannels.ReadGameScriptCatalog)!;
			for (const file of [moon, broken, tool]) expect(await open(null, file)).toEqual({ ok: true, value: undefined });
			expect(games).toEqual([moon, broken]);
			expect(fake.windows).toHaveLength(3);
			expect(fake.ipcEvents.listenerCount("editor:drain-log-result")).toBe(3);
			for (const window of fake.windows) expect(window.events.has("close")).toBe(true);
			const sender = (url: string) => {
				const frame = { url };
				return { senderFrame: frame, sender: { mainFrame: frame } };
			};
			const moonSender = sender(fake.windows[0]!.url);
			await vi.waitFor(async () => expect(await read(moonSender, moon)).toEqual({ ok: true, value: { server: expect.any(Number), status: snapshot } }));
			expect(await read(moonSender, broken)).toEqual({ ok: false, error: "Not the project's editor." });
			expect(await readCatalog(moonSender, moon)).toEqual({ ok: true, value: {
				server: expect.any(Number),
				status: { ...snapshot, entries: [expect.objectContaining({ Name: "CMoon", Module: "Moon" })] },
				managed: { state: "absent", revision: 0, completed: 0, successful: 0, error: null, catalog: null },
			} });
			expect(await readCatalog(moonSender, broken)).toEqual({ ok: false, error: "Not the project's editor." });
			expect(await readCatalog({ ...moonSender, senderFrame: { url: fake.windows[0]!.url } }, moon)).toEqual({ ok: false, error: "Not the project's editor." });
			expect(await readCatalog(sender(fake.windows[1]!.url), broken)).toEqual({ ok: true, value: null });
			expect(await readCatalog(sender(fake.windows[2]!.url), tool)).toEqual({ ok: true, value: null });
			expect(await read(sender(fake.windows[1]!.url), broken)).toEqual({ ok: true, value: null });
			expect(await read(sender(fake.windows[2]!.url), tool)).toEqual({ ok: true, value: null });
			fake.windows[0]!.events.get("closed")!();
			expect(await read(moonSender, moon)).toEqual({ ok: false, error: "Not the project's editor." });
			expect(await readCatalog(moonSender, moon)).toEqual({ ok: false, error: "Not the project's editor." });
			expect(released).toEqual([moon]);
		} finally {
			fake.appEvents.get("before-quit")?.();
			for (const server of servers) { server.closeAllConnections(); server.close(); }
			vi.doUnmock("../Source/Main/ProjectToolchain");
			vi.doUnmock("electron");
		}
	}, 15000);

	it("keeps monitor geometry callbacks for the non-Windows custom caption", async () => {
		const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
		Object.defineProperty(process, "platform", { value: "linux" });
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fake.electron);
		try {
			vi.resetModules();
			await import("../Source/Main/Main");
			fake.ready();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(await fake.handlers.get("cse:window-command")!({ sender: {} }, "state")).toEqual({
				Maximized: false, Fullscreen: false,
			});
		} finally {
			Object.defineProperty(process, "platform", platform);
			vi.doUnmock("electron");
		}
	});

	it("opens the project browser when ready; a project opens in a UI Designer window; the folder dialog; closing every window quits", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		vi.stubEnv("CSE_UI_DESIGNER_URL", "http://127.0.0.1:5175/");
		const fake = FakeElectron({ canceled: false, filePaths: ["/chosen"] });
		vi.doMock("electron", () => fake.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		expect(fake.windows).toEqual([]);
		fake.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(fake.windows[0]).toMatchObject({ title: "Critical Success Engine - Projects", isolated: true });
		expect(fake.windows[0]!.url).toMatch(/^file:\/\/.*\/Modules\/Editor\/ProjectBrowser\/index\.html$/);
		expect(fake.windows[0]!.preload).toMatch(/preload\.cjs$/);
		expect(await fake.handlers.get("cse:window-command")!({ sender: null }, "state")).toEqual({ Maximized: false, Fullscreen: false });
		expect(await fake.handlers.get("cse:window-command")!({ sender: {} }, "state")).toEqual({
			Maximized: false, Fullscreen: false, ...(process.platform === "win32" ? { NativeCaption: true } : {}),
		});
		const frame = { url: "http://127.0.0.1:9999/" };
		for (const senderFrame of [null, {}, frame]) {
			expect(await fake.handlers.get(ProjectChannels.ReadGameCompileStatus)!({ senderFrame, sender: { mainFrame: frame } }, "/Moon.cseproject"))
				.toEqual({ ok: false, error: "Not the project's editor." });
		}
		expect(await fake.handlers.get(ProjectChannels.PickFolder)!(null)).toEqual({ ok: true, value: "/chosen" });
		expect(await fake.handlers.get(ProjectChannels.PickProjectFile)!(null)).toEqual({ ok: true, value: "/chosen" });
		await fake.handlers.get(ProjectChannels.OpenInDesigner)!(null, "/games/Moon/Moon.cseproject");
		expect(fake.windows[1]).toMatchObject({ title: "UI Designer", url: "http://127.0.0.1:5175/?project=%2Fgames%2FMoon%2FMoon.cseproject", width: 900, height: 620 });
		vi.stubEnv("CSE_EDITOR_URL", "http://127.0.0.1:5179/");
		vi.stubEnv("CSE_EDITOR_DIR", join(sandbox, "Editor"));
		const edited = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => edited.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		await edited.handlers.get(ProjectChannels.OpenInEditor)!(null, "/games/Moon/Moon.cseproject");
		expect(edited.windows.at(-1)).toMatchObject({ title: "Editor", url: "http://127.0.0.1:5179/", width: 1440, height: 900 });
		expect(await fake.handlers.get(ProjectChannels.List)!(null)).toEqual({ ok: true, value: [] }); // the registry from CSE_PROJECTS_REGISTRY
		expect(await fake.handlers.get(DesignerChannels.IdProblem)!(null, "/nowhere.cseproject", "Hud")).toMatchObject({ ok: false }); // the designer's calls are there too
		fake.appEvents.get("window-all-closed")!();
		expect(fake.electron.app.quit).toHaveBeenCalled();
		vi.doUnmock("electron");
	});

	it("a built project opens in the system's browser; quitting stops what the runner started", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fake.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		const site = join(sandbox, "Moon", "Binaries", "Web", "Dev");
		mkdirSync(site, { recursive: true });
		writeFileSync(join(sandbox, "Moon", "Moon.cseproject"), "{}");
		writeFileSync(join(site, "index.html"), "");
		expect(await fake.handlers.get(ProjectChannels.Run)!(null, join(sandbox, "Moon", "Moon.cseproject"), "web:dev")).toEqual({ ok: true, value: undefined });
		expect(fake.electron.shell.openExternal).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/));
		// Solution Explorer's deletes go to the recycle bin.
		expect(await fake.handlers.get(SolutionChannels.Delete)!(null, join(sandbox, "Moon", "Moon.cseproject"), "Binaries")).toEqual({ ok: true, value: undefined });
		expect(fake.electron.shell.trashItem).toHaveBeenCalledWith(join(sandbox, "Moon", "Binaries"));
		fake.appEvents.get("before-quit")!();
		vi.doUnmock("electron");
	});

	it("a cancelled folder dialog answers nothing; dev servers and the templates folder come from the environment", async () => {
		vi.stubEnv("CSE_PROJECT_BROWSER_URL", "http://127.0.0.1:5177/");
		vi.stubEnv("CSE_TEMPLATES_DIR", Templates);
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fake.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		fake.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(fake.windows[0]!.url).toBe("http://127.0.0.1:5177/");
		expect(await fake.handlers.get(ProjectChannels.PickFolder)!(null)).toEqual({ ok: true, value: null });
		expect(await fake.handlers.get(ProjectChannels.PickProjectFile)!(null)).toEqual({ ok: true, value: null });
		const templates = await fake.handlers.get(ProjectChannels.Templates)!(null) as { value: { Name: string; }[]; };
		expect(templates.value.map((t) => t.Name)).toContain("Blank");
		// CSE_HOME: where new projects go by default
		vi.stubEnv("CSE_HOME", sandbox);
		const homed = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => homed.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		homed.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(await homed.handlers.get(ProjectChannels.DefaultLocation)!(null)).toEqual({ ok: true, value: join(sandbox, "CSE Projects") });
		vi.stubEnv("CSE_HOME", "");
		const empty = FakeElectron({ canceled: false, filePaths: [] }); // "chosen" with no path: nothing
		vi.doMock("electron", () => empty.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		empty.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(await empty.handlers.get(ProjectChannels.PickFolder)!(null)).toEqual({ ok: true, value: null });
		expect(await empty.handlers.get(ProjectChannels.PickProjectFile)!(null)).toEqual({ ok: true, value: null });
		vi.doUnmock("electron");
	});

	it("plays a layout in its own view and hides that view", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		delete process.env["CSE_UI_DESIGNER_URL"];
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fake.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		const payload = { layout: {}, theme: {}, bounds: { x: 1, y: 2, width: 3, height: 4 } };
		const open = fake.handlers.get("designer:player-open")!;
		const close = fake.handlers.get("designer:player-close")!;
		expect(await open({ sender: null }, payload)).toMatchObject({ ok: false, error: "No designer window" });
		expect(await open({ sender: {} }, payload)).toMatchObject({ ok: false, error: "No designer window" });
		fake.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(await open({ sender: {} }, payload)).toMatchObject({ ok: true });
		expect(fake.views[0]!.url).toMatch(/player\.html$/);
		expect([fake.views[0]!.bounds, fake.views[0]!.visible]).toEqual([payload.bounds, true]);
		const replaced = { ...payload, bounds: { x: 5, y: 6, width: 7, height: 8 } };
		expect(await open({ sender: {} }, replaced)).toMatchObject({ ok: true });
		fake.views[0]!.loaded.get("did-finish-load")!();
		expect(fake.views[0]!.sent.at(-1)).toEqual(replaced);
		expect(await open({ sender: {} }, payload)).toMatchObject({ ok: true });
		expect(fake.views[0]!.sent.at(-1)).toEqual(payload);
		expect(await close({ sender: {} })).toMatchObject({ ok: true });
		expect(fake.views[0]!.visible).toBe(false);
		expect(await close({ sender: null })).toMatchObject({ ok: true });
		fake.windows[0]!.events.get("closed")!();
		expect(fake.views[0]!.close).toHaveBeenCalledTimes(1);
		expect(fake.views[0]!.closed).toBe(true);
		vi.stubEnv("CSE_UI_DESIGNER_URL", "http://127.0.0.1:5175/index.html");
		const custom = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => custom.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		custom.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(await custom.handlers.get("designer:player-open")!({ sender: {} }, payload)).toMatchObject({ ok: true });
		expect(custom.views[0]!.url).toBe("http://127.0.0.1:5175/player.html");
		vi.doUnmock("electron");
	});
});

describe("the designer's IPC, and starting on the designer alone", () => {
	it("answers the designer's calls on a project", async () => {
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>>();
		const { DesignerService } = await import("../Source/Main/DesignerService");
		RegisterDesignerIpc({ handle: (channel: string, handler: never) => { handlers.set(channel, handler); } }, new DesignerService());
		const project = Service().Create({ Template: "Blank", Name: "Ball", Location: sandbox }).File;
		expect([...handlers.keys()]).toEqual(Object.values(DesignerChannels));
		expect(await handlers.get(DesignerChannels.Open)!(null, project)).toMatchObject({ ok: true, value: { Name: "Ball" } });
		expect(await handlers.get(DesignerChannels.Components)!(null, project)).toMatchObject({ok:true,value:{Entries:[],Modules:{},Styles:[]}});
		expect(((await handlers.get(DesignerChannels.CodeFiles)!(null, project)) as { value: string[]; }).value).toContain("Source/BallModule.ts");
		expect(await handlers.get(DesignerChannels.CodeWrite)!(null, project, "Source/New.ts", "export {};\n")).toEqual({ ok: true, value: undefined });
		expect(await handlers.get(DesignerChannels.SetTheme)!(null, project, { Kit: "classic", Theme: "win98" })).toEqual({ ok: true, value: undefined });
		expect(await handlers.get(DesignerChannels.CodeRead)!(null, project, "Source/New.ts")).toEqual({ ok: true, value: "export {};\n" });
		expect(await handlers.get(DesignerChannels.IdProblem)!(null, project, "Hud")).toEqual({ ok: true, value: null });
		const layout = JSON.stringify({ Format: 1, Name: "Hud", Script: "", Root: { Name: "Root", Type: "canvas", X: 0, Y: 0, Width: 800, Height: 500, Props: {}, Children: [] } });
		expect(await handlers.get(DesignerChannels.Save)!(null, project, { Id: "Hud", Layout: layout })).toMatchObject({ ok: true });
		expect(await handlers.get(DesignerChannels.Read)!(null, project, "Hud")).toMatchObject({ ok: true });
		expect(await handlers.get(DesignerChannels.MakeFolder)!(null, project, "Menus")).toMatchObject({ ok: true, value: ["Menus"] });
		expect(await handlers.get(DesignerChannels.Folders)!(null, project)).toMatchObject({ ok: true, value: ["Menus"] });
		expect(await handlers.get(DesignerChannels.MoveDocument)!(null, project, "Hud", "Menus")).toMatchObject({ ok: true });
	});

	it("--ui-designer opens the designer on its own (it will ask for the project)", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const argv = process.argv;
		process.argv = [...argv, "--ui-designer"];
		const windows: { title: string; url: string; }[] = [];
		let ready: () => void = () => undefined;
		vi.doMock("electron", () => ({
			app: { whenReady: () => new Promise<void>((resolve) => { ready = resolve; }), on: () => undefined, quit: vi.fn(), getPath: (name: string) => join(sandbox, name), setPath: vi.fn() },
			BrowserWindow: class {
				public constructor(options: { title: string; }) { windows.push({ title: options.title, url: "" }); }
				public setMenuBarVisibility(): void { /* none */ }
				public loadURL(url: string): Promise<void> { windows.at(-1)!.url = url; return Promise.resolve(); }
			},
			Menu: { setApplicationMenu: () => undefined },
			ipcMain: { handle: () => undefined },
			dialog: { showOpenDialog: vi.fn() },
		}));
		vi.resetModules();
		await import("../Source/Main/Main");
		ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		process.argv = argv;
		expect(windows).toHaveLength(1);
		expect(windows[0]!.title).toBe("UI Designer");
		expect(windows[0]!.url).toMatch(/UIDesigner\/index\.html$/); // no ?project: it asks
		vi.doUnmock("electron");
	});

	it("opens the designer on a project from --project or a .cseproject argument", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const argv = process.argv;
		process.argv = [...argv, "--ui-designer", "--project", "/games/Moon/Moon.cseproject"];
		const fake = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fake.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		fake.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(fake.windows[0]!.url).toContain("project=%2Fgames%2FMoon%2FMoon.cseproject");
		process.argv = [...argv, "--ui-designer", "/games/Ball/Ball.cseproject"];
		const fromArg = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => fromArg.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		fromArg.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		process.argv = argv;
		expect(fromArg.windows[0]!.url).toContain("project=%2Fgames%2FBall%2FBall.cseproject");
		vi.doUnmock("electron");
	});
});

describe("a packaged project manager", () => {
	it("finds the engine beside the original executable, AppImage, or the running file", async () => {
		delete process.env["CSE_ENGINE_ROOT"];
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		vi.stubEnv("CSE_TEMPLATES_DIR", Templates);
		const argv = process.argv;
		process.argv = [...argv, "--cse-profile", join(sandbox, "profile")];
		const portable = FakeElectron({ canceled: true, filePaths: [] });
		portable.electron.app.isPackaged = true;
		vi.stubEnv("PORTABLE_EXECUTABLE_DIR", join(sandbox, "Binaries", "Programs"));
		vi.doMock("electron", () => portable.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		expect(portable.electron.app.setPath).toHaveBeenCalledWith("userData", resolve(join(sandbox, "profile")));
		delete process.env["PORTABLE_EXECUTABLE_DIR"];
		vi.stubEnv("APPIMAGE", join(sandbox, "ProjectManager.AppImage"));
		const appImage = FakeElectron({ canceled: true, filePaths: [] });
		appImage.electron.app.isPackaged = true;
		vi.doMock("electron", () => appImage.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		delete process.env["APPIMAGE"];
		const exe = FakeElectron({ canceled: true, filePaths: [] });
		exe.electron.app.isPackaged = true;
		vi.doMock("electron", () => exe.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		process.argv = argv;
		exe.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(exe.windows[0]!.title).toBe("Critical Success Engine - Projects");
		vi.doUnmock("electron");
	});

	it("a smoke launch exits 0 when the UI started, 1 when it did not or the page failed to load", async () => {
		vi.stubEnv("CSE_PROJECTS_REGISTRY", join(sandbox, "Projects.json"));
		const argv = process.argv;
		process.argv = [...argv, "--cse-smoke", "0"];
		const ok = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => ok.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		ok.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		ok.windows[0]!.events.get("did-finish-load")!();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(ok.electron.app.exit).toHaveBeenCalledWith(0);
		const missing = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => missing.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		missing.ready();
		await new Promise((resolve) => setTimeout(resolve, 0));
		missing.windows[0]!.executeJavaScript.mockResolvedValue(false);
		missing.windows[0]!.events.get("did-finish-load")!();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(missing.electron.app.exit).toHaveBeenCalledWith(1);
		process.argv = [...argv, "--cse-smoke"];
		vi.useFakeTimers();
		const failed = FakeElectron({ canceled: true, filePaths: [] });
		vi.doMock("electron", () => failed.electron);
		vi.resetModules();
		await import("../Source/Main/Main");
		failed.ready();
		await Promise.resolve();
		failed.windows[0]!.events.get("did-fail-load")!();
		expect(failed.electron.app.exit).toHaveBeenCalledWith(1);
		failed.windows[0]!.events.get("did-finish-load")!();
		await vi.advanceTimersByTimeAsync(5000);
		expect(failed.electron.app.exit).toHaveBeenCalledWith(0);
		vi.useRealTimers();
		process.argv = argv;
		vi.doUnmock("electron");
	});
});
