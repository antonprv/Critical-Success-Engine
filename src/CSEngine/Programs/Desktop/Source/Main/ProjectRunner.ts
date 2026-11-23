// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { get, type Server } from "node:http";
import { createServer as createSocketServer, type AddressInfo } from "node:net";
import { basename, dirname, extname, join } from "node:path";
import { Task, TaskCompletionSource } from "@cse/task";
import { ParseProject, ProjectKind } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor";
import { PackageApp, PackageInWsl, type PackageOptions } from "./Packager";
import { StopDevProcess } from "./Processes";
import { ServeDirectory } from "./ProjectStaticServer";

import { WriteElectronShell } from "./ProjectElectronShell";

export {
	WriteElectronShell, type ShellOptions, type ShellProfiler,
} from "./ProjectElectronShell";
export { IsolationHeaders, ServeDirectory } from "./ProjectStaticServer";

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
