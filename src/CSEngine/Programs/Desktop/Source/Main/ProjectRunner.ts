// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { basename, dirname, extname, join } from "node:path";
import { ParseProject, ProjectKind } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor";
import { PackageApp, PackageInWsl, type PackageOptions } from "./Packager";
import { ProjectDevServers } from "./ProjectDevServers";
import { ServeDirectory } from "./ProjectStaticServer";

import { RunBuildCommand } from "./ProjectBuildCommand";
import { WriteElectronShell } from "./ProjectElectronShell";

import {
	BuildDirectory, BuildModes, DesktopPlatformOf, ExecutableName, HasBuild,
	IsProgram, ProjectRunAvailability, ShellDirectory, SiteDirectory,
	type BuildConfiguration, type BuildPlatform, type DesktopPlatform,
	type RunAvailability, type RunMode,
} from "./ProjectBuildLayout";

export {
	BuildDirectory, DesktopPlatformOf, ExecutableName, IsProgram, ShellDirectory, SiteDirectory,
	type BuildConfiguration, type BuildPlatform, type DesktopPlatform,
	type RunAvailability, type RunMode,
} from "./ProjectBuildLayout";

export {
	WriteElectronShell, type ShellOptions, type ShellProfiler,
} from "./ProjectElectronShell";
export { Pnpm } from "./ProjectDevServers";
export { IsolationHeaders, ServeDirectory } from "./ProjectStaticServer";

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

/** The program build's Vite config, from @cse/program's folder (three passes: the page, main, preload). */
const ProgramConfig = ["--configLoader", "runner", "--config", "Build/vite.program.config.ts"];

/** Runs and builds projects for the project browser, with the Core's Vite (CSE_PROJECT names the project, CSE_OUT_DIR where the site goes). */
export class ProjectRunner {
	private readonly _spawn: typeof spawn;
	private readonly _devServers: ProjectDevServers;
	private readonly _hosted = new Map<string, { Url: string; Server: Server; }>();
	private _disposed = false;

	/** This machine's desktop platform: a desktop build of it runs here. */
	private readonly _system: DesktopPlatform | null;

	public constructor(private readonly _options: ProjectRunnerOptions) {
		this._spawn = _options.Spawn ?? spawn;
		this._devServers = new ProjectDevServers(_options, this._spawn);
		this._system = DesktopPlatformOf(_options.Platform ?? process.platform);
	}

	public Availability(file: string): RunAvailability {
		return ProjectRunAvailability(file, this._system);
	}

	/** dev: the dev server starts (once per project) and the page opens in the browser. Web: the build is hosted and opened in the browser. Desktop: its executable runs. */
	public async Run(file: string, mode: RunMode): Promise<void> {
		if (this._disposed) throw new Error("The project runner is closed");
		if (mode === "dev") {
			if (IsProgram(file)) await this.StartProgramDev(file);
			else {
				const url = await this._devServers.Start(file);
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
		const url = await this._devServers.Start(file);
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
		await RunBuildCommand(this._spawn, ["exec", "vite", "build", ...modeArguments], { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_PLATFORM: platform }, this._options.CoreDirectory);
		if (!HasBuild(directory)) throw new Error(`The build finished but ${directory} has no index.html`);
	}

	public Dispose(): void {
		this._disposed = true;
		this._devServers.Dispose();
		for (const { Server } of this._hosted.values()) Server.close();
		this._hosted.clear();
	}

	private get ProgramDirectory(): string {
		return this._options.ProgramDirectory ?? join(this._options.CoreDirectory, "../Modules/Engine/Program");
	}

	/** A program's three passes (the page, main, preload) into the folder, with @cse/program's Vite. */
	private async BuildProgram(file: string, directory: string, configuration: BuildConfiguration): Promise<void> {
		const env = { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_CONFIGURATION: configuration };
		for (const pass of [[], ["--mode", "main"], ["--mode", "preload"]]) await RunBuildCommand(this._spawn, ["exec", "vite", "build", ...ProgramConfig, ...pass], env, this.ProgramDirectory);
	}

	/**
	 * A program in development: its page from @cse/program's dev server (hot reload), in a window of its own Electron
	 * shell (main and preload built into Intermediate/Shell/DevShell), which loads the server's page (CSE_PROGRAM_URL).
	 */
	private async StartProgramDev(file: string): Promise<void> {
		const shell = join(dirname(file), "Intermediate", "Shell", "DevShell");
		const env = { CSE_PROJECT: file, CSE_OUT_DIR: shell, CSE_CONFIGURATION: "Dev" };
		const url = await this._devServers.Start(file, this.ProgramDirectory, ["exec", "vite", ...ProgramConfig], env);
		for (const pass of [["--mode", "main"], ["--mode", "preload"]]) {
			if (this._disposed) throw new Error("The project runner is closed");
			await RunBuildCommand(this._spawn, ["exec", "vite", "build", ...ProgramConfig, ...pass], env, this.ProgramDirectory);
		}
		if (this._disposed) throw new Error("The project runner is closed");
		const name = basename(file, ".cseproject");
		writeFileSync(join(shell, "package.json"), `${JSON.stringify({ name: name.toLowerCase(), productName: name, version: "1.0.0", main: "main.cjs" }, null, 2)}\n`);
		const child = this._spawn(this._options.ElectronPath ?? process.execPath, [shell], { cwd: shell, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, CSE_PROGRAM_URL: url }, stdio: "ignore", detached: true });
		child.once("error", () => undefined);
		child.unref();
	}
}
