// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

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
export const BuildModes = Object.fromEntries(Platforms.flatMap((platform) => Configurations.map((configuration) => [
	`${platform.toLowerCase()}:${configuration.toLowerCase()}`, { Platform: platform, Configuration: configuration },
]))) as Record<Exclude<RunMode, "dev">, { Platform: BuildPlatform; Configuration: BuildConfiguration; }>;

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

export const HasBuild = (directory: string): boolean => existsSync(join(directory, "index.html"));

/**
 * Dev is always possible; a build mode only when its build is there: a Web one's site; a desktop one's executable
 * (and its Data/), and only on its own system (a Linux build made on Windows runs on Linux).
 */
export function ProjectRunAvailability(file: string, system: DesktopPlatform | null): RunAvailability {
	const program = IsProgram(file);
	const name = basename(file, ".cseproject");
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
