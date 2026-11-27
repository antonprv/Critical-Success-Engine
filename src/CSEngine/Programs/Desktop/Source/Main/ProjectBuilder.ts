// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { spawn } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { PackageApp, PackageInWsl, type FPackageOptions } from "./Packager";
import { RunBuildCommand } from "./ProjectBuildCommand";
import {
	BuildDirectory, HasBuild, IsProgram, ShellDirectory, SiteDirectory,
	type FBuildConfiguration, type FBuildPlatform, type FDesktopPlatform,
} from "./ProjectBuildLayout";
import { WriteElectronShell } from "./ProjectElectronShell";
import type { FProjectRunnerOptions } from "./ProjectRunner";

/** The program build's Vite config, from @cse/program's folder (three passes: the page, main, preload). */
export const ProgramConfig = ["--configLoader", "runner", "--config", "Build/vite.program.config.ts"];

/** Builds web artifacts and prepares desktop packages. */
export class CSProjectBuilder {
	public constructor(
		private readonly _options: Pick<FProjectRunnerOptions, "CoreDirectory" | "Package" | "PackageInWsl">,
		private readonly _spawn: typeof spawn,
		private readonly _system: FDesktopPlatform | null,
		private readonly _programDirectory: string,
	) {}

	/**
	 * Builds the project into Binaries/<platform>/<configuration>. Web: the site there. Windows, Linux: the site in
	 * Data/ there (hardened or not, as the configuration says), the Electron shell packaged beside it into one
	 * executable - <Name>.exe, <Name>.AppImage - and Logs/ but in a Prod build; the source maps of a hardened build go
	 * beside the folder (<configuration>.Symbols). A program is all in its executable.
	 */
	public async Build(file: string, platform: FBuildPlatform, configuration: FBuildConfiguration): Promise<{ Directory: string; Executable?: string; }> {
		const directory = BuildDirectory(file, platform, configuration);
		const program = IsProgram(file);
		if (platform === "Web") {
			if (program) throw new Error("A program is built for the desktop only (Windows or Linux)");
			await this.BuildSiteInternal(file, directory, configuration, "Web");
			return { Directory: directory };
		}
		// (asked first: a build that could not be packaged here is not made)
		const packager = this.PackagerInternal(platform);
		const name = basename(file, ".cseproject");
		const shell = ShellDirectory(file, platform, configuration);
		rmSync(shell, { recursive: true, force: true });
		if (program) {
			await this.BuildProgramInternal(file, shell, configuration);
			if (!HasBuild(shell)) throw new Error(`The build finished but ${shell} has no index.html`);
		} else {
			const site = SiteDirectory(file, platform, configuration);
			await this.BuildSiteInternal(file, site, configuration, "Desktop");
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
	private PackagerInternal(platform: FDesktopPlatform): (options: FPackageOptions) => Promise<string> {
		const system = this._system;
		if (platform === system) return this._options.Package ?? PackageApp;
		if (platform === "Linux" && system === "Windows") return this._options.PackageInWsl ?? PackageInWsl;
		throw new Error(`A ${platform} build is made on ${platform}${platform === "Linux" ? " (or on Windows, in WSL)" : ""}, not here`);
	}

	/** The engine's site with the Core's Vite into a folder (its modes: development, test - hardened, with the console - and production). */
	private async BuildSiteInternal(file: string, directory: string, configuration: FBuildConfiguration, platform: "Web" | "Desktop"): Promise<void> {
		const modeArguments = configuration === "Dev" ? ["--mode", "development"] : configuration === "Test" ? ["--mode", "test"] : [];
		await RunBuildCommand(this._spawn, ["exec", "vite", "build", ...modeArguments], { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_PLATFORM: platform }, this._options.CoreDirectory);
		if (!HasBuild(directory)) throw new Error(`The build finished but ${directory} has no index.html`);
	}

	/** A program's three passes (the page, main, preload) into the folder, with @cse/program's Vite. */
	private async BuildProgramInternal(file: string, directory: string, configuration: FBuildConfiguration): Promise<void> {
		const env = { CSE_PROJECT: file, CSE_OUT_DIR: directory, CSE_CONFIGURATION: configuration };
		for (const pass of [[], ["--mode", "main"], ["--mode", "preload"]]) await RunBuildCommand(this._spawn, ["exec", "vite", "build", ...ProgramConfig, ...pass], env, this._programDirectory);
	}
}

/** @deprecated Use CSProjectBuilder. */
export { CSProjectBuilder as ProjectBuilder };
