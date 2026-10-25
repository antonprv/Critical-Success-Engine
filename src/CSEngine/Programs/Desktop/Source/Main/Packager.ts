// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

/** A file type the packaged program opens (written into an installer; a portable program registers itself, S6-07). */
export interface PackagedFileType {
	/** Without the dot: "cstables". */
	Extension: string;
	Name: string;
	Description: string;
	/** Its MIME type on Linux ("application/x-cstables" when not given). */
	MimeType?: string;
}

/** The systems a program is packaged for (macOS is not, for now). */
export type PackagePlatform = "win32" | "linux";

export interface PackageOptions {
	/** The program's folder: its package.json (whose "main" is the Electron entry) and everything it loads. */
	App: string;
	/** Where the executable goes (a project's Binaries/<Windows|Linux>/<Configuration>). */
	Output: string;
	/** The executable's and the window's name ("Moonrise" → Moonrise.exe, Moonrise.AppImage). */
	Name: string;
	/** Reverse-domain id (com.criticalsuccess.moonrise): Windows groups the program's windows and settings by it. */
	Id: string;
	Version?: string;
	/** An .ico (Windows) or a .png (Linux); the Electron icon without one. */
	Icon?: string;
	FileTypes?: readonly PackagedFileType[];
	/**
	 * portable: one file that runs from anywhere (an .exe on Windows, an AppImage on Linux); dir: a folder with the
	 * executable and its files.
	 */
	Target?: "portable" | "dir";
	/** The system to package for: this one by default (electron-builder makes an AppImage only on Linux). */
	Platform?: PackagePlatform;
}

/** The part of electron-builder's API used (tests replace it). */
export type Builder = (options: { projectDir: string; win?: string[]; linux?: string[]; config: Record<string, unknown>; }) => Promise<string[]>;

/** The Electron version the program is packaged with: the one the tools run on. */
export function ElectronVersion(): string {
	const require = createRequire(__filename);
	return (JSON.parse(readFileSync(require.resolve("electron/package.json"), "utf8")) as { version: string; }).version;
}

/** The system a program is packaged for by default: this one, if it is one of those. */
export function PackagePlatformOf(platform: NodeJS.Platform): PackagePlatform {
	if (platform === "win32" || platform === "linux") return platform;
	throw new Error(`Programs are packaged for Windows and Linux only, not ${platform}`);
}

/** A file type's MIME type on Linux. */
export const MimeTypeOf = (type: PackagedFileType): string => type.MimeType ?? `application/x-${type.Extension.toLowerCase()}`;

/** The electron-builder configuration for a program (exported for the tests and the docs). */
export function BuilderConfig(options: PackageOptions): Record<string, unknown> {
	const icon = (extension: string): Record<string, string> => (options.Icon?.toLowerCase().endsWith(extension) ? { icon: options.Icon } : {});
	const types = options.FileTypes ?? [];
	return {
		appId: options.Id,
		productName: options.Name,
		electronVersion: ElectronVersion(),
		directories: { output: options.Output },
		// The app is what the folder holds (a built site and its shell): nothing to install, no native modules to rebuild.
		npmRebuild: false,
		asar: true,
		// the native physics is loaded (process.dlopen) and run (a utility process) from files of its own, not the archive;
		// a dev build's profiler is imported as ES modules (profiler/)
		asarUnpack: ["physics-native/**", "profiler/**"],
		// Chromium's locales but these two go: tens of megabytes less.
		electronLanguages: ["en-US", "ru"],
		extraMetadata: { version: options.Version ?? "1.0.0" },
		win: { ...icon(".ico"), signAndEditExecutable: true },
		portable: { artifactName: "${productName}.exe" },
		// The executable is named as the program (not after package.json's lower-case name); its .desktop entry says
		// which files it opens.
		linux: {
			...icon(".png"), executableName: options.Name, category: types.length > 0 ? "Utility" : "Game",
			...(types.length > 0 ? { mimeTypes: types.map(MimeTypeOf) } : {}),
		},
		appImage: { artifactName: "${productName}.AppImage" },
		...(types.length > 0 ? { fileAssociations: types.map((type) => ({ ext: type.Extension, name: type.Name, description: type.Description, mimeType: MimeTypeOf(type) })) } : {}),
	};
}

async function DefaultBuilder(options: Parameters<Builder>[0]): Promise<string[]> {
	// Only when packaging: electron-builder is big, and the app may run where it isn't installed.
	const { build } = await import("electron-builder");
	return build(options as never);
}

/** What electron-builder makes on each system: its target for one file, its unpacked folder, the executable's suffix. */
const Platforms = {
	win32: { Portable: "portable", Unpacked: "win-unpacked", Suffix: ".exe" },
	linux: { Portable: "AppImage", Unpacked: "linux-unpacked", Suffix: ".AppImage" },
} as const;

/**
 * Packages a program into an executable with electron-builder: Electron's runtime inside, so it runs on a machine with
 * no Node, browser or anything else - a portable .exe on Windows, an AppImage on Linux. Returns the executable's path.
 * electron-builder's working folders (win-unpacked, linux-unpacked, its debug files) are removed, so the output holds
 * only the program.
 */
export async function PackageApp(options: PackageOptions, builder: Builder = DefaultBuilder): Promise<string> {
	if (!existsSync(join(options.App, "package.json"))) throw new Error(`${options.App} has no package.json: nothing to package`);
	const platform = options.Platform ?? PackagePlatformOf(process.platform);
	const { Portable, Unpacked, Suffix } = Platforms[platform];
	const target = options.Target === "dir" ? "dir" : Portable;
	const artifacts = await builder({ projectDir: resolve(options.App), [platform === "win32" ? "win" : "linux"]: [target], config: BuilderConfig(options) });
	const unpacked = join(options.Output, Unpacked);
	if (target === "dir") return join(unpacked, platform === "win32" ? `${options.Name}.exe` : options.Name);
	rmSync(unpacked, { recursive: true, force: true });
	rmSync(join(options.Output, "builder-debug.yml"), { force: true });
	rmSync(join(options.Output, "builder-effective-config.yaml"), { force: true });
	const executable = artifacts.find((artifact) => artifact.toLowerCase().endsWith(Suffix.toLowerCase()));
	if (!executable) throw new Error(`electron-builder made no ${Suffix} (it made: ${artifacts.join(", ") || "nothing"})`);
	return executable;
}
