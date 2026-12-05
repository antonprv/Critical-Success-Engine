// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { spawn } from "node:child_process";
import { SpawnProjectProcess } from "./ProjectToolchain";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { EProjectKind, ParseProject } from "../../../../Core/Source/Engine/Projects/ProjectDescriptor";
import { type FPackageOptions } from "./Packager";
import { CSProjectDevServers } from "./ProjectDevServers";
import type { FGameCompileSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectCompileStatus";
import type { FGameScriptCatalogSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectScriptCatalogStatus";
import type { FGameModuleReadinessSnapshot } from "../../../../Core/Source/Engine/Projects/ProjectModuleReadiness";
import type { FGameProjectLogSnapshot } from "./ProjectLogStatus";
import { CSProjectStaticServers } from "./ProjectStaticServer";

import { StartProgramDev } from "./ProjectProgramDev";
import { CSProjectBuilder } from "./ProjectBuilder";

import {
	BuildDirectory, BuildModes, DesktopPlatformOf, ExecutableName,
	IsProgram, ProjectRunAvailability,
	type FBuildConfiguration, type FBuildPlatform, type FDesktopPlatform,
	type FRunAvailability, type FRunMode,
} from "./ProjectBuildLayout";

export {
	BuildDirectory, DesktopPlatformOf, ExecutableName, IsProgram, ShellDirectory, SiteDirectory,
	type FBuildConfiguration, type FBuildPlatform, type FDesktopPlatform,
	type FRunAvailability, type FRunMode,
} from "./ProjectBuildLayout";

export {
	WriteElectronShell, type FShellOptions, type FShellProfiler,
} from "./ProjectElectronShell";
export { Pnpm } from "./ProjectDevServers";
export { IsolationHeaders, ServeDirectory } from "./ProjectStaticServer";

export interface FProjectRunnerOptions {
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
	Package?: (options: FPackageOptions) => Promise<string>;
	/** Packages a Linux build on Windows (electron-builder in WSL by default; tests replace it). */
	PackageInWsl?: (options: FPackageOptions) => Promise<string>;
	/** The system this machine runs (process.platform by default): a desktop build of it runs here. */
	Platform?: NodeJS.Platform;
	/** How often and how many times to ask the dev server whether it is up (500 ms, 120 times: a minute). */
	DevPollMs?: number;
	DevPollAttempts?: number;
	RuntimeLogSessions?: boolean;
}

/** Runs and builds projects for the project browser, with the Core's Vite (CSE_PROJECT names the project, CSE_OUT_DIR where the site goes). */
export class CSProjectRunner {
	private readonly _spawn: typeof spawn;
	private readonly _builder: CSProjectBuilder;
	private readonly _devServers: CSProjectDevServers;
	private readonly _hosted = new CSProjectStaticServers();
	private _disposed = false;

	/** This machine's desktop platform: a desktop build of it runs here. */
	private readonly _system: FDesktopPlatform | null;

	public constructor(private readonly _options: FProjectRunnerOptions) {
		this._spawn = _options.Spawn ?? SpawnProjectProcess;
		this._devServers = new CSProjectDevServers(_options, this._spawn);
		this._system = DesktopPlatformOf(_options.Platform ?? process.platform);
		this._builder = new CSProjectBuilder(_options, this._spawn, this._system, this.ProgramDirectory);
	}

	public Availability(file: string): FRunAvailability {
		return ProjectRunAvailability(file, this._system);
	}

	/** dev: the dev server starts (once per project) and the page opens in the browser. Web: the build is hosted and opened in the browser. Desktop: its executable runs. */
	public async Run(file: string, mode: FRunMode): Promise<void> {
		if (this._disposed) throw new Error("The project runner is closed");
		if (mode === "dev") {
			if (IsProgram(file)) await StartProgramDev(
				file, this.ProgramDirectory, this._options.ElectronPath,
				this._devServers, this._spawn, () => this._disposed,
			);
			else {
				await this._devServers.Start(file, undefined, undefined, undefined, "external", this._options.RuntimeLogSessions);
				if (this._disposed) throw new Error("The project runner is closed");
				const url = await this._devServers.BeginLogSession(file, "external");
				if (this._disposed) throw new Error("The project runner is closed");
				await this._options.Open(url);
			}
			return;
		}
		const { Platform, Configuration } = BuildModes[mode];
		const directory = BuildDirectory(file, Platform, Configuration);
		if (!this.Availability(file)[mode]) throw new Error(`There is no ${Platform} ${Configuration} build to run here in ${directory}: build the project first`);
		if (Platform !== "Web") {
			const physicsLog = await this._devServers.BeginPhysicsLog(file);
			if (this._disposed) throw new Error("The project runner is closed");
			const child = this._spawn(join(directory, ExecutableName(basename(file, ".cseproject"), Platform)), [], { cwd: directory, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ...(physicsLog ? { CSE_PHYSICS_LOG_URL: physicsLog.url, CSE_PHYSICS_LOG_SESSION: physicsLog.token } : {}) }, stdio: "ignore", detached: true });
			child.once("error", () => undefined);
			child.unref();
			return;
		}
		const url = await this._hosted.Start(directory);
		if (this._disposed) throw new Error("The project runner is closed");
		await this._options.Open(url);
	}

	/** Prepares the game dev server for an embedded host without opening a browser. */
	public async PrepareGamePreview(file: string): Promise<string> {
		if (this._disposed) throw new Error("The project runner is closed");
		if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error("The project file does not exist or is not a file");
		if (extname(file) !== ".cseproject") throw new Error("Select a .cseproject file to preview the game");
		const project = ParseProject(readFileSync(file, "utf8"));
		if (project.Kind === EProjectKind.Program) throw new Error("A program cannot be used as a game preview");
		const url = await this._devServers.Start(file, undefined, undefined, undefined, "editor", this._options.RuntimeLogSessions);
		if (this._disposed) throw new Error("The project runner is closed");
		return url;
	}

	public BeginGamePreviewLog(file: string, windowId: number): Promise<string> {
		return this._devServers.BeginLogSession(file, windowId);
	}

	public EndGamePreviewLog(file: string, windowId: number): Promise<void> {
		return this._devServers.EndLogSession(file, windowId);
	}

	public CloseGamePreviewLogWindow(windowId: number): void {
		this._devServers.CloseLogWindow(windowId);
	}

	public ReadGameCompileStatus(file: string): Promise<FGameCompileSnapshot | null> {
		return this._devServers.ReadCompileStatus(file);
	}

	public ReadGameScriptCatalog(file: string): Promise<FGameScriptCatalogSnapshot | null> {
		return this._devServers.ReadScriptCatalog(file);
	}

	public ReadGameModuleReadiness(file: string): Promise<FGameModuleReadinessSnapshot | null> {
		return this._devServers.ReadModuleReadiness(file);
	}

	public RetryGameModulePreparation(file: string): Promise<FGameModuleReadinessSnapshot | null> {
		return this._devServers.RetryModuleReadiness(file);
	}

	public ReadProjectLogs(file: string, after = 0): Promise<FGameProjectLogSnapshot | null> {
		return this._devServers.ReadProjectLogs(file, after);
	}

	public ReleaseGamePreview(file: string): void { this._devServers.Release(file, "editor"); }

	public Build(file: string, platform: FBuildPlatform, configuration: FBuildConfiguration): Promise<{ Directory: string; Executable?: string; }> {
		return this._builder.Build(file, platform, configuration);
	}

	public Dispose(): void {
		this._disposed = true;
		this._devServers.Dispose();
		this._hosted.Dispose();
	}

	private get ProgramDirectory(): string {
		return this._options.ProgramDirectory ?? join(this._options.CoreDirectory, "../Modules/Engine/Program");
	}
}

/** @deprecated Use CSProjectRunner. */
export { CSProjectRunner as ProjectRunner };

/** @deprecated Use FProjectRunnerOptions. */
export type { FProjectRunnerOptions as ProjectRunnerOptions };

export type { BuildConfiguration, BuildPlatform, DesktopPlatform, RunAvailability, RunMode } from "./ProjectBuildLayout";
export type { ShellOptions, ShellProfiler } from "./ProjectElectronShell";
