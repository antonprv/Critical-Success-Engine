// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, get, type Server } from "node:http";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { Task, TaskCompletionSource } from "@cse/task";
import { ParseProject, ProjectKind } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor";
import { PackageApp, PackageInWsl, type PackageOptions } from "./Packager";
import { StopDevProcess } from "./Processes";

/** Dev: as developed (readable); Test: hardened, with the developer console; Prod: hardened, without it. */
export type BuildConfiguration = "Dev" | "Test" | "Prod";
/**
 * Web: the static site (for a browser). Windows, Linux: the desktop game - one executable (an .exe, an AppImage) with
 * its site beside it in Data/, and Logs/ but in a Prod build.
 */
export type BuildPlatform = "Web" | "Windows" | "Linux";
/** The systems a desktop build is made for. */
export type DesktopPlatform = Exclude<BuildPlatform, "Web">;
/** How the project browser runs a project: the dev server in a browser, or a finished build of a platform and configuration. */
export type RunMode = "dev" | `${"web" | "windows" | "linux"}:${"dev" | "test" | "prod"}`;
export type RunAvailability = Record<RunMode, boolean>;

const Configurations: readonly BuildConfiguration[] = ["Dev", "Test", "Prod"];
const Platforms: readonly BuildPlatform[] = ["Web", "Windows", "Linux"];
/** Each build mode's platform and configuration ("windows:test": Windows, Test). */
const BuildModes = Object.fromEntries(Platforms.flatMap((platform) => Configurations.map((configuration) => [
	`${platform.toLowerCase()}:${configuration.toLowerCase()}`, { Platform: platform, Configuration: configuration },
]))) as Record<Exclude<RunMode, "dev">, { Platform: BuildPlatform; Configuration: BuildConfiguration; }>;

export interface ProjectRunnerOptions {
	/** The engine's Vite project (src/CSEngine/Core): it builds the project named by CSE_PROJECT. */
	CoreDirectory: string;
	/** @cse/program (Modules/Engine/Program): it builds programs (S6-14); CoreDirectory/../Modules/Engine/Program by default. */
	ProgramDirectory?: string;
	/** Shows a page in the system's browser. */
	Open(url: string): void | Promise<void>;
	/** The Electron executable that runs a Desktop build (the desktop app's own by default). */
	ElectronPath?: string;
	/** Tests replace the process spawner. */
	Spawn?: typeof spawn;
	/** Packages a desktop build for this machine's system (electron-builder by default; tests replace it). */
	Package?: (options: PackageOptions) => Promise<string>;
	/** Packages a Linux build on Windows (electron-builder in WSL by default; tests replace it). */
	PackageInWsl?: (options: PackageOptions) => Promise<string>;
	/** The system this machine runs (process.platform by default): a desktop build of it runs here. */
	Platform?: NodeJS.Platform;
	/** How often and how many times to ask the dev server whether it is up (500 ms, 120 times: a minute). */
	DevPollMs?: number;
	DevPollAttempts?: number;
}

const MimeTypes: Record<string, string> = {
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8", ".json": "application/json", ".csedata": "application/json", ".map": "application/json",
	".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
	".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};

/** A project's finished build: Binaries/<Web|Windows|Linux>/<Dev|Test|Prod> next to the .cseproject, so platforms never overwrite each other. */
export const BuildDirectory = (file: string, platform: BuildPlatform, configuration: BuildConfiguration): string => join(dirname(file), "Binaries", platform, configuration);
/** Where a build's site goes: the Web build's folder itself, a desktop build's Data/ beside its executable. */
export const SiteDirectory = (file: string, platform: BuildPlatform, configuration: BuildConfiguration): string => {
	const directory = BuildDirectory(file, platform, configuration);
	return platform === "Web" ? directory : join(directory, "Data");
};
/** What is packaged into a desktop build's executable (the Electron shell; a program's whole build): Intermediate/, not shipped. */
export const ShellDirectory = (file: string, platform: DesktopPlatform, configuration: BuildConfiguration): string => join(dirname(file), "Intermediate", "Shell", platform, configuration);
/** A desktop build's executable: <Name>.exe on Windows, <Name>.AppImage on Linux. */
export const ExecutableName = (name: string, platform: DesktopPlatform): string => `${name}${platform === "Windows" ? ".exe" : ".AppImage"}`;
/** The desktop platform of a system (null: none - macOS is not one, for now). */
export function DesktopPlatformOf(system: NodeJS.Platform): DesktopPlatform | null {
	return system === "win32" ? "Windows" : system === "linux" ? "Linux" : null;
}
/** Whether a .cseproject is a program (S6-14: no engine, desktop only), built by @cse/program rather than the Core. */
export function IsProgram(file: string): boolean {
	try {
		return (JSON.parse(readFileSync(file, "utf8")) as { Kind?: unknown; }).Kind === "Program";
	} catch {
		return false;
	}
}

/** The program build's Vite config, from @cse/program's folder (three passes: the page, main, preload). */
const ProgramConfig = ["--configLoader", "runner", "--config", "Build/vite.program.config.ts"];

const HasBuild = (directory: string): boolean => existsSync(join(directory, "index.html"));
/** pnpm's command: run through the shell on Windows, which finds whichever it is there - pnpm.exe (pnpm 11 and on), pnpm.cmd (npm's). */
export const Pnpm = "pnpm";

//#region static hosting

/**
 * What makes a game's page cross-origin isolated (`crossOriginIsolated`): its workers may then share memory
 * (SharedArrayBuffer - the desktop transport, docs/transport-design.md 3.1). `credentialless`, not `require-corp`: a
 * resource from elsewhere still loads (without credentials) instead of being blocked for lacking its own header.
 */
export const IsolationHeaders = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "credentialless",
} as const;

/** Serves a folder on 127.0.0.1 (a game's workers and wasm need http, not file://). Port 0: any free one. */
export async function ServeDirectory(root: string): Promise<{ Url: string; Server: Server; }> {
	const base = resolve(root);
	const server = createServer((request, response) => {
		void (async () => {
			try {
				const path = decodeURIComponent(request.url!.split("?")[0]!); // a server request always has its url
				const file = resolve(base, `.${path.endsWith("/") ? `${path}index.html` : path}`);
				if (file !== base && !file.startsWith(base + sep)) { response.writeHead(403).end(); return; }
				const body = await readFile(file);
				response.writeHead(200, { "Content-Type": MimeTypes[extname(file).toLowerCase()] ?? "application/octet-stream", ...IsolationHeaders }).end(body);
			} catch {
				response.writeHead(404).end();
			}
		})();
	});
	const listening = new TaskCompletionSource();
	server.listen(0, "127.0.0.1", () => listening.TrySetResult());
	await listening.Task;
	return { Url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, Server: server };
}

//#endregion

//#region electron shell

const ElectronMain = `// Generated by the Critical Success Engine's Build (Electron), packaged into the game's executable. The game's files are
// in Data/ beside the executable (else beside this script: electron . in a folder with both); its logs go to Logs/ there
// in a Dev and a Test build (package.json's cseLogs), a Prod build writes none.
// --cse-uncapped: no frame-rate limit (the perf harness); --cse-smoke <seconds>: quit with 0 that long after the page
// loaded, 1 if it didn't (the packaging smoke test); --cse-profile <folder>: keep settings, saves and logs there;
// --cse-wasm-physics: the WebAssembly physics even where the native one is (physics-native/); --cse-physics-stats: the
// native physics logs its step times every 2 s.
const { app, BrowserWindow, ipcMain, Menu, screen, utilityProcess } = require("electron");
let normalWindowBounds;
ipcMain.handle("cse:window-command", (event, command) => {
	if (!["state", "minimize", "maximize", "close", "aero", "opaque"].includes(command)) throw new Error("Unknown window command");
	if (!main || event.sender !== main.webContents) return { Maximized: false, Fullscreen: false };
	const bounds = main.getBounds();
	const display = screen.getDisplayMatching(bounds);
	const matches = target => ["x", "y", "width", "height"].every(key => Math.abs(bounds[key] - target[key]) <= 1);
	const fullscreen = main.isFullScreen() || (process.platform === "win32" && matches(display.bounds));
	const nativeMaximized = main.isMaximized();
	const state = { Maximized: nativeMaximized || (process.platform === "win32" && matches(display.workArea)), Fullscreen: fullscreen };
	if (!state.Maximized && !state.Fullscreen) normalWindowBounds = bounds;
	if (command === "aero" || command === "opaque") {
		const supported = process.platform === "win32" && Number(require("node:os").release().split(".")[2]) >= 22621;
		state.Backdrop = command === "aero" && supported;
		if (supported) {
			main.setBackgroundColor(state.Backdrop ? "#00000000" : "#222222");
			main.setBackgroundMaterial(state.Backdrop ? "acrylic" : "none");
		}
	}
	if (command === "minimize") main.minimize();
	if (command === "maximize") {
		if (state.Maximized) {
			main.unmaximize();
			if (!nativeMaximized && normalWindowBounds) {
				main.setBounds(normalWindowBounds);
				const actual = main.getBounds();
				const corrected = {...normalWindowBounds};
				for (const key of ["x", "y", "width", "height"]) corrected[key] += Math.max(-1, Math.min(1, normalWindowBounds[key] - actual[key]));
				if (["x", "y", "width", "height"].some(key => corrected[key] !== normalWindowBounds[key])) main.setBounds(corrected);
			}
		} else main.maximize();
		state.Maximized = !state.Maximized;
	}
	if (command === "close") main.close();
	return state;
});
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { appendFileSync, existsSync, mkdirSync } = require("node:fs");
const { dirname, extname, join, resolve, sep } = require("node:path");
const Mime = ${JSON.stringify(MimeTypes)};
// cross-origin isolated: the game's workers may share memory (SharedArrayBuffer)
const Isolation = ${JSON.stringify(IsolationHeaders)};
const shell = resolve(__dirname);
const settings = (() => { try { return require(join(shell, "package.json")); } catch { return {}; } })();
// where the executable is: a portable .exe and an AppImage say so (they run from a copy unpacked elsewhere)
const home = process.env.PORTABLE_EXECUTABLE_DIR || (process.env.APPIMAGE ? dirname(process.env.APPIMAGE) : dirname(process.execPath));
const root = [join(home, "Data"), shell].find((folder) => existsSync(join(folder, "index.html"))) || shell;
const argument = (name) => { const at = process.argv.indexOf(name); return at < 0 ? null : (process.argv[at + 1] ?? ""); };
if (argument("--cse-profile")) app.setPath("userData", resolve(argument("--cse-profile")));
if (!app.requestSingleInstanceLock()) { app.quit(); }
// (--cse-profile: the smoke test's own folder for them)
const logs = argument("--cse-profile") ? join(app.getPath("userData"), "logs") : settings.cseLogs ? join(home, "Logs") : null;
const log = (line) => { if (!logs) return; try { mkdirSync(logs, { recursive: true }); appendFileSync(join(logs, "main.log"), new Date().toISOString() + " " + line + "\\n"); } catch { /* no log */ } };
process.on("uncaughtException", (error) => { log("uncaught: " + (error.stack || error.message)); app.exit(1); });
if (argument("--cse-uncapped") !== null) {
	app.commandLine.appendSwitch("disable-frame-rate-limit");
	app.commandLine.appendSwitch("disable-gpu-vsync");
}
app.commandLine.appendSwitch("disable-renderer-backgrounding");
// a laptop with two GPUs: the game draws on the discrete one
app.commandLine.appendSwitch("force_high_performance_gpu");
let main = null;
// The native physics (a library NativeAOT built, and the host that runs the physics worker on it): in a utility process
// of its own, started when the page's orchestrator sends the worker's first message (through the preload).
// (packaged: unpacked next to the archive, app.asar.unpacked - a library can't be loaded from inside it)
const physicsFolder = [join(root.replace(/app\\.asar$/, "app.asar.unpacked"), "physics-native"), join(root, "physics-native")].find((folder) => existsSync(folder)) || "";
const physicsHost = join(physicsFolder, "physics-host.mjs");
const physicsLibrary = ["PhysicsBridge.dll", "PhysicsBridge.so"].map((file) => join(physicsFolder, file)).find((file) => existsSync(file));
// (a physics process that crashed - a processor without AVX2, say - turns it off for the session: the page reloads
// on the WebAssembly physics)
let nativePhysics = !!physicsLibrary && existsSync(physicsHost) && argument("--cse-wasm-physics") === null;
let physics = null;
ipcMain.on("cse-native-physics", (event) => { event.returnValue = nativePhysics; });
const stopPhysics = () => { if (physics) { const stopped = physics; physics = null; stopped.kill(); } };
ipcMain.on("cse-physics", (event, data) => {
	if (!main || event.sender !== main.webContents) return;
	if (data === null) { stopPhysics(); return; }
	// the worker's init (PhysicsMsg.Init, 0): a page (re)loaded, a fresh process
	if (data.message && data.message.type === 0) {
		stopPhysics();
		const stats = argument("--cse-physics-stats") !== null ? ["--stats"] : [];
		const started = utilityProcess.fork(physicsHost, [...stats, physicsLibrary], { serviceName: "Critical Success Physics", stdio: "pipe" });
		started.stderr.on("data", (chunk) => log("physics: " + String(chunk).trim()));
		started.on("exit", (code) => {
			log("physics exit " + code);
			if (physics !== started) return;
			physics = null;
			if (code !== 0 && main) { log("physics: the native physics failed - WebAssembly from now on"); nativePhysics = false; main.reload(); }
		});
		physics = started;
		log("physics: native " + physicsLibrary);
	}
	if (physics) physics.postMessage(data, event.ports);
});
// The developer console's profiler (a dev build: profiler/ is there): what only DevTools sees - every thread's garbage
// collections and what was allocated where (Perf/HostProfile.mjs) - and the traces saved where the build says
// (package.json's cseProfiling: the project's Saved/Profiling), else in the user's data.
const profilerFolder = join(root.replace(/app[.]asar$/, "app.asar.unpacked"), "profiler");
let hostProfile = null;
const profilingFolder = () => settings.cseProfiling || join(app.getPath("userData"), "Saved", "Profiling");
ipcMain.on("cse-profiler-available", (event) => { event.returnValue = existsSync(join(profilerFolder, "HostProfile.mjs")); });
ipcMain.handle("cse-profiler", async (event, operation, data) => {
	if (!main || event.sender !== main.webContents) return null;
	if (operation === "save") {
		const folder = profilingFolder();
		const file = join(folder, require("node:path").basename(String(data.name)));
		mkdirSync(folder, { recursive: true });
		await require("node:fs/promises").writeFile(file, Buffer.from(data.bytes));
		log("profiler: saved " + file);
		return file;
	}
	if (!hostProfile) {
		const { HostProfile } = await import(require("node:url").pathToFileURL(join(profilerFolder, "HostProfile.mjs")).href);
		hostProfile = new HostProfile(main.webContents, require("electron").contentTracing);
	}
	if (operation === "start") return hostProfile.Start();
	if (operation === "stop") return hostProfile.Stop(data.SyncEpoch, data.Started);
	if (operation === "gc") return hostProfile.CollectGarbage();
	return null;
});
app.on("second-instance", () => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } });
const server = createServer((request, response) => {
	(async () => {
		try {
			const path = decodeURIComponent((request.url || "/").split("?")[0]);
			const file = resolve(root, "." + (path.endsWith("/") ? path + "index.html" : path));
			if (file !== root && !file.startsWith(root + sep)) { response.writeHead(403).end(); return; }
			const body = await readFile(file);
			response.writeHead(200, { "Content-Type": Mime[extname(file).toLowerCase()] || "application/octet-stream", ...Isolation }).end(body);
		} catch { response.writeHead(404).end(); }
	})();
});
server.listen(0, "127.0.0.1", () => {
	app.whenReady().then(() => {
		Menu.setApplicationMenu(null);
		main = new BrowserWindow({ width: 1280, height: 720, frame: false, autoHideMenuBar: true,
			transparent: process.platform === "win32" && Number(require("node:os").release().split(".")[2]) >= 22621,
			icon: join(root, "assets", process.platform === "win32" ? "EngineIcon.ico" : "EngineIcon.png"), webPreferences: {
			contextIsolation: true, nodeIntegration: false, sandbox: true,
			preload: join(shell, "electron-preload.cjs"),
		} });
		const smoke = argument("--cse-smoke");
		if (smoke !== null) {
			main.webContents.once("did-finish-load", () => setTimeout(() => {
				void main.webContents.executeJavaScript("typeof window.cseDesktop === 'object'").then((ready) => {
					log(ready ? "smoke: ok" : "smoke: desktop bridge did not start");
					app.exit(ready ? 0 : 1);
				}, () => { log("smoke: desktop bridge check failed"); app.exit(1); });
			}, Number(smoke || 10) * 1000));
			main.webContents.once("did-fail-load", (_event, code, reason) => { log("smoke: load failed " + code + " " + reason); app.exit(1); });
		}
		// A crashed page is logged and loaded again rather than left blank.
		main.webContents.on("render-process-gone", (_event, details) => { log("page gone: " + details.reason); if (details.reason !== "clean-exit") main.reload(); });
		main.loadURL("http://127.0.0.1:" + server.address().port + "/");
		log("started " + app.getVersion());
		// which GPU draws (0x10de NVIDIA, 0x1002 AMD, 0x8086 Intel)
		app.getGPUInfo("basic").then((info) => {
			const gpu = (info.gpuDevice || []).find((device) => device.active) || (info.gpuDevice || [])[0];
			if (gpu) log("gpu: vendor 0x" + gpu.vendorId.toString(16) + " device 0x" + gpu.deviceId.toString(16));
		}, () => undefined);
	});
});
app.on("window-all-closed", () => { stopPhysics(); server.close(); app.quit(); });
`;

const ElectronPreload = `// Generated by the Critical Success Engine's Build (Electron): what the game's page may ask of the shell.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cseWindow", { Command: (command) => ipcRenderer.invoke("cse:window-command", command) });
// The native physics is there (main says so): the page's orchestrator sends the physics worker's messages here
// (Workers/OrchestratorUtils/DesktopPhysics.ts), with their ports, and they go on to main and the physics process.
// The developer console's profiler (a dev build): saves traces, records what only DevTools sees, collects garbage.
const profiler = ipcRenderer.sendSync("cse-profiler-available") === true
	? {
		SaveTrace: (name, bytes) => ipcRenderer.invoke("cse-profiler", "save", { name, bytes }),
		StartHostTrace: () => ipcRenderer.invoke("cse-profiler", "start"),
		StopHostTrace: (sync) => ipcRenderer.invoke("cse-profiler", "stop", sync),
		CollectGarbage: () => ipcRenderer.invoke("cse-profiler", "gc"),
	}
	: undefined;
contextBridge.exposeInMainWorld("cseDesktop", { NativePhysics: ipcRenderer.sendSync("cse-native-physics") === true, Profiler: profiler });
window.addEventListener("message", (event) => {
	if (event.source !== window || !event.data || typeof event.data !== "object" || !("cseDesktopPhysics" in event.data)) return;
	ipcRenderer.postMessage("cse-physics", event.data.cseDesktopPhysics, event.ports);
});
`;

/** What a dev build's shell takes for the developer console's profiler: the Core's Perf modules and where traces go. */
export interface ShellProfiler {
	/** The engine's Vite project (its Perf/HostProfile.mjs and Perf/Trace.mjs are copied as profiler/). */
	CoreDirectory: string;
	/** The project's Saved/Profiling. */
	Profiling: string;
}

/** What a shell is written with. */
export interface ShellOptions {
	/** The built site (its profiler/ goes there): the shell's own folder by default. */
	Site?: string;
	/** Whether the game logs to Logs/ beside its executable (a Dev and a Test build; a Prod build writes no logs). */
	Logs?: boolean;
	/** The developer console's profiler (a Dev and a Test build). */
	Profiler?: ShellProfiler | null;
}

/**
 * Writes an Electron shell: electron-main.cjs, its preload and the package.json that names it (what is packaged into
 * the executable); a build with the console also gets the profiler (profiler/ in the site, and where its traces go).
 */
export function WriteElectronShell(directory: string, projectName: string, options: ShellOptions = {}): void {
	const profiler = options.Profiler ?? null;
	const site = options.Site ?? directory;
	mkdirSync(directory, { recursive: true });
	for (const file of ["EngineIcon.svg", "EngineIcon.png", "EngineIcon.ico"]) {
		const source = join(site, "assets", file);
		if (site !== directory && existsSync(source)) {
			mkdirSync(join(directory, "assets"), { recursive: true });
			copyFileSync(source, join(directory, "assets", file));
		}
	}
	writeFileSync(join(directory, "electron-main.cjs"), ElectronMain);
	writeFileSync(join(directory, "electron-preload.cjs"), ElectronPreload);
	// (an engine without its Perf modules - a packaged one - builds without the host's half of the profiler)
	if (profiler && existsSync(join(profiler.CoreDirectory, "Perf", "HostProfile.mjs"))) {
		mkdirSync(join(site, "profiler"), { recursive: true });
		for (const file of ["HostProfile.mjs", "Trace.mjs"]) copyFileSync(join(profiler.CoreDirectory, "Perf", file), join(site, "profiler", file));
	}
	writeFileSync(join(directory, "package.json"), `${JSON.stringify({
		name: projectName.toLowerCase(), version: "1.0.0", main: "electron-main.cjs",
		...options.Logs ? { cseLogs: true } : {}, ...profiler ? { cseProfiling: profiler.Profiling } : {},
	}, null, 2)}\n`);
}

//#endregion

/** Runs and builds projects for the project browser, with the Core's Vite (CSE_PROJECT names the project, CSE_OUT_DIR where the site goes). */
export class ProjectRunner {
	private readonly _spawn: typeof spawn;
	private readonly _dev = new Map<string, { Process: ChildProcess; Url: string; Ready: Promise<string>; }>();
	private readonly _starting = new Map<string, Promise<string>>();
	private readonly _hosted = new Map<string, { Url: string; Server: Server; }>();
	private _disposed = false;

	/** This machine's desktop platform: a desktop build of it runs here. */
	private readonly _system: DesktopPlatform | null;

	public constructor(private readonly _options: ProjectRunnerOptions) {
		this._spawn = _options.Spawn ?? spawn;
		this._system = DesktopPlatformOf(_options.Platform ?? process.platform);
	}

	/**
	 * Dev is always possible; a build mode only when its build is there: a Web one's site; a desktop one's executable
	 * (and its Data/), and only on its own system (a Linux build made on Windows runs on Linux).
	 */
	public Availability(file: string): RunAvailability {
		const program = IsProgram(file);
		const name = basename(file, ".cseproject");
		const system = this._system;
		const built = (mode: Exclude<RunMode, "dev">): boolean => {
			const { Platform, Configuration } = BuildModes[mode];
			if (Platform === "Web") return !program && HasBuild(BuildDirectory(file, Platform, Configuration));
			return Platform === system && existsSync(join(BuildDirectory(file, Platform, Configuration), ExecutableName(name, Platform)))
				&& (program || HasBuild(SiteDirectory(file, Platform, Configuration)));
		};
		return Object.fromEntries([
			["dev", existsSync(file)], ...(Object.keys(BuildModes) as Exclude<RunMode, "dev">[]).map((mode) => [mode, built(mode)]),
		]) as RunAvailability;
	}

	/** dev: the dev server starts (once per project) and the page opens in the browser. Web: the build is hosted and opened in the browser. Desktop: its executable runs. */
	public async Run(file: string, mode: RunMode): Promise<void> {
		if (this._disposed) throw new Error("The project runner is closed");
		if (mode === "dev") {
			if (IsProgram(file)) await this.StartProgramDev(file);
			else {
				const url = await this.StartDev(file);
				if (this._disposed) throw new Error("The project runner is closed");
				await this._options.Open(url);
			}
			return;
		}
		const { Platform, Configuration } = BuildModes[mode];
		const directory = BuildDirectory(file, Platform, Configuration);
		if (!this.Availability(file)[mode]) throw new Error(`There is no ${Platform} ${Configuration} build to run here in ${directory}: build the project first`);
		if (Platform !== "Web") {
			const child = this._spawn(join(directory, ExecutableName(basename(file, ".cseproject"), Platform)), [], { cwd: directory, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined }, stdio: "ignore", detached: true });
			child.once("error", () => undefined);
			child.unref();
			return;
		}
		let hosted = this._hosted.get(directory);
		if (!hosted) this._hosted.set(directory, hosted = await ServeDirectory(directory));
		await this._options.Open(hosted.Url);
	}

	/** Prepares the game dev server for an embedded host without opening a browser. */
	public async PrepareGamePreview(file: string): Promise<string> {
		if (this._disposed) throw new Error("The project runner is closed");
		if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error("The project file does not exist or is not a file");
		if (extname(file) !== ".cseproject") throw new Error("Select a .cseproject file to preview the game");
		const project = ParseProject(readFileSync(file, "utf8"));
		if (project.Kind === ProjectKind.Program) throw new Error("A program cannot be used as a game preview");
		const url = await this.StartDev(file);
		if (this._disposed) throw new Error("The project runner is closed");
		return url;
	}

	/**
	 * Builds the project into Binaries/<platform>/<configuration>. Web: the site there. Windows, Linux: the site in
	 * Data/ there (hardened or not, as the configuration says), the Electron shell packaged beside it into one
	 * executable - <Name>.exe, <Name>.AppImage - and Logs/ but in a Prod build; the source maps of a hardened build go
	 * beside the folder (<configuration>.Symbols). A program is all in its executable.
	 */
	public async Build(file: string, platform: BuildPlatform, configuration: BuildConfiguration): Promise<{ Directory: string; Executable?: string; }> {
		const directory = BuildDirectory(file, platform, configuration);
		const program = IsProgram(file);
		if (platform === "Web") {
			if (program) throw new Error("A program is built for the desktop only (Windows or Linux)");
			await this.BuildSite(file, directory, configuration, "Web");
			return { Directory: directory };
		}
		// (asked first: a build that could not be packaged here is not made)
		const packager = this.Packager(platform);
		const name = basename(file, ".cseproject");
		const shell = ShellDirectory(file, platform, configuration);
		rmSync(shell, { recursive: true, force: true });
		if (program) {
			await this.BuildProgram(file, shell, configuration);
			if (!HasBuild(shell)) throw new Error(`The build finished but ${shell} has no index.html`);
		} else {
			const site = SiteDirectory(file, platform, configuration);
			await this.BuildSite(file, site, configuration, "Desktop");
			// the source maps beside the build, not in it
			if (existsSync(`${site}.Symbols`)) {
				rmSync(`${directory}.Symbols`, { recursive: true, force: true });
				renameSync(`${site}.Symbols`, `${directory}.Symbols`);
			}
			// the native physics built here is this system's: of no use to another (it runs the WebAssembly one)
			if (platform !== this._system) rmSync(join(site, "physics-native"), { recursive: true, force: true });
			// (the console records traces in a Dev and a Test build; a Prod build has no logs)
			if (configuration === "Prod") rmSync(join(directory, "Logs"), { recursive: true, force: true });
			WriteElectronShell(shell, name, {
				Site: site, Logs: configuration !== "Prod",
				Profiler: configuration !== "Prod" ? { CoreDirectory: this._options.CoreDirectory, Profiling: join(dirname(file), "Saved", "Profiling") } : null,
			});
		}
		const executable = await packager({
			App: shell, Output: directory, Name: name, Id: `com.criticalsuccess.${name.toLowerCase()}`, Platform: platform === "Windows" ? "win32" : "linux",
		});
		return { Directory: directory, Executable: executable };
	}

	/** What packages a desktop build here: electron-builder for this system, WSL's for Linux on Windows. */
	private Packager(platform: DesktopPlatform): (options: PackageOptions) => Promise<string> {
		const system = this._system;
		if (platform === system) return this._options.Package ?? PackageApp;
		if (platform === "Linux" && system === "Windows") return this._options.PackageInWsl ?? PackageInWsl;
		throw new Error(`A ${platform} build is made on ${platform}${platform === "Linux" ? " (or on Windows, in WSL)" : ""}, not here`);
	}

	/** The engine's site with the Core's Vite into a folder (its modes: development, test - hardened, with the console - and production). */
	private async BuildSite(file: string, directory: string, configuration: BuildConfiguration, platform: "Web" | "Desktop"): Promise<void> {
		const modeArguments = configuration === "Dev" ? ["--mode", "development"] : configuration === "Test" ? ["--mode", "test"] : [];
		await this.Exec(["exec", "vite", "build", ...modeArguments], { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_PLATFORM: platform });
		if (!HasBuild(directory)) throw new Error(`The build finished but ${directory} has no index.html`);
	}

	public Dispose(): void {
		this._disposed = true;
		for (const { Process } of this._dev.values()) StopDevProcess(Process);
		for (const { Server } of this._hosted.values()) Server.close();
		this._dev.clear();
		this._hosted.clear();
	}

	private get ProgramDirectory(): string {
		return this._options.ProgramDirectory ?? join(this._options.CoreDirectory, "../Modules/Engine/Program");
	}

	/** A program's three passes (the page, main, preload) into the folder, with @cse/program's Vite. */
	private async BuildProgram(file: string, directory: string, configuration: BuildConfiguration): Promise<void> {
		const env = { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_CONFIGURATION: configuration };
		for (const pass of [[], ["--mode", "main"], ["--mode", "preload"]]) await this.Exec(["exec", "vite", "build", ...ProgramConfig, ...pass], env, this.ProgramDirectory);
	}

	/**
	 * A program in development: its page from @cse/program's dev server (hot reload), in a window of its own Electron
	 * shell (main and preload built into Intermediate/Shell/DevShell), which loads the server's page (CSE_PROGRAM_URL).
	 */
	private async StartProgramDev(file: string): Promise<void> {
		const shell = join(dirname(file), "Intermediate", "Shell", "DevShell");
		const env = { CSE_PROJECT: file, CSE_OUT_DIR: shell, CSE_CONFIGURATION: "Dev" };
		const url = await this.StartDev(file, this.ProgramDirectory, ["exec", "vite", ...ProgramConfig], env);
		for (const pass of [["--mode", "main"], ["--mode", "preload"]]) {
			if (this._disposed) throw new Error("The project runner is closed");
			await this.Exec(["exec", "vite", "build", ...ProgramConfig, ...pass], env, this.ProgramDirectory);
		}
		if (this._disposed) throw new Error("The project runner is closed");
		const name = basename(file, ".cseproject");
		writeFileSync(join(shell, "package.json"), `${JSON.stringify({ name: name.toLowerCase(), productName: name, version: "1.0.0", main: "main.cjs" }, null, 2)}\n`);
		const child = this._spawn(this._options.ElectronPath ?? process.execPath, [shell], { cwd: shell, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, CSE_PROGRAM_URL: url }, stdio: "ignore", detached: true });
		child.once("error", () => undefined);
		child.unref();
	}

	private async StartDev(file: string, cwd = this._options.CoreDirectory, command = ["exec", "vite"], env: Record<string, string> = { CSE_PROJECT: file }): Promise<string> {
		const running = this._dev.get(file);
		if (running && running.Process.exitCode === null) return running.Ready;
		const pending = this._starting.get(file);
		if (pending) return pending;
		const start = this.LaunchDev(file, cwd, command, env);
		this._starting.set(file, start);
		try { return await start; }
		finally { if (this._starting.get(file) === start) this._starting.delete(file); }
	}

	private async LaunchDev(file: string, cwd: string, command: string[], env: Record<string, string>): Promise<string> {
		const port = await FreePort();
		if (this._disposed) throw new Error("The project runner is closed");
		const url = `http://127.0.0.1:${port}/`;
		// The editor can already be using this install. Starting a server must not replace its dependencies.
		const child = this._spawn(Pnpm, [...command, "--host", "127.0.0.1", "--port", String(port)], {
			cwd, env: { ...process.env, ...env, PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "warn" },
			stdio: "ignore", shell: process.platform === "win32", detached: process.platform !== "win32",
		});
		const ready = this.WaitForDev(file, child, url);
		this._dev.set(file, { Process: child, Url: url, Ready: ready });
		return ready;
	}

	private async WaitForDev(file: string, child: ChildProcess, url: string): Promise<string> {
		let failure: string | null = null;
		child.once("error", (error) => { failure = error.message; });
		child.once("exit", (code) => {
			failure ??= `the dev server exited with code ${code}`;
			if (this._dev.get(file)?.Process === child) this._dev.delete(file);
		});
		const attempts = this._options.DevPollAttempts ?? 120;
		const interval = this._options.DevPollMs ?? 500;
		for (let attempt = 0; attempt < attempts; attempt++) {
			if (failure !== null) {
				if (this._dev.get(file)?.Process === child) this._dev.delete(file);
				throw new Error(`The dev server did not start: ${failure}`);
			}
			const responds = await Responds(url);
			if (failure !== null || this._disposed) {
				if (this._dev.get(file)?.Process === child) this._dev.delete(file);
				throw new Error(`The dev server did not start: ${failure ?? "the project runner is closed"}`);
			}
			if (responds) return url;
			const waited = new TaskCompletionSource();
			setTimeout(() => waited.TrySetResult(), interval);
			await waited.Task;
		}
		StopDevProcess(child);
		if (this._dev.get(file)?.Process === child) this._dev.delete(file);
		throw new Error(`The dev server did not answer in ${(attempts * interval) / 1000} seconds`);
	}

	/** Runs `pnpm <args>` in the Core (or `cwd`); fails with the end of its output. */
	private Exec(args: string[], env: Record<string, string>, cwd = this._options.CoreDirectory): Task {
		const exited = new TaskCompletionSource();
		const done = (): boolean => exited.TrySetResult();
		const fail = (error: Error): boolean => exited.TrySetError(error);
		{
			const child = this._spawn(Pnpm, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
			let tail = "";
			const keep = (chunk: Buffer): void => { tail = (tail + chunk.toString()).slice(-2000); };
			child.stdout?.on("data", keep);
			child.stderr?.on("data", keep);
			child.once("error", (error) => fail(new Error(`Could not start pnpm: ${error.message}`)));
			child.once("exit", (code) => (code === 0 ? done() : fail(new Error(`The build failed (exit code ${code}):\n${tail.trim()}`))));
		}
		return exited.Task;
	}
}

function FreePort(): Task<number> {
	const found = new TaskCompletionSource<number>();
	const probe = createSocketServer();
	probe.once("error", found.TrySetError.bind(found));
	probe.listen(0, "127.0.0.1", () => {
		const { port } = probe.address() as AddressInfo;
		probe.close(() => found.TrySetResult(port));
	});
	return found.Task;
}

function Responds(url: string): Task<boolean> {
	const answered = new TaskCompletionSource<boolean>();
	const request = get(url, (response) => { response.resume(); answered.TrySetResult(response.statusCode! < 500); }); // a client response always has its status
	request.once("error", () => answered.TrySetResult(false));
	request.setTimeout(1000, () => { request.destroy(); answered.TrySetResult(false); });
	return answered.Task;
}
