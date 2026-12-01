// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { RequiredNodeVersion } from "./ProjectToolchain";

/** A file type the packaged program opens (written into an installer; a portable program registers itself, S6-07). */
export interface FPackagedFileType {
	/** Without the dot: "cstables". */
	Extension: string;
	Name: string;
	Description: string;
	/** Its MIME type on Linux ("application/x-cstables" when not given). */
	MimeType?: string;
}

/** The systems a program is packaged for (macOS is not, for now). */
export type FPackagePlatform = "win32" | "linux";

export interface FPackageOptions {
	/** The program's folder: its package.json (whose "main" is the Electron entry) and everything it loads. */
	App: string;
	/** Where the executable goes (a project's Binaries/<Windows|Linux>/<Configuration>). */
	Output: string;
	/** The executable's and the window's name ("Moonrise" → Moonrise.exe, Moonrise.AppImage). */
	Name: string;
	/** Reverse-domain id (com.criticalsuccess.moonrise): Windows groups the program's windows and settings by it. */
	Id: string;
	Version?: string;
	/** Override the shared application icon: .ico on Windows or .png on Linux. */
	Icon?: string;
	FileTypes?: readonly FPackagedFileType[];
	/**
	 * portable: one file that runs from anywhere (an .exe on Windows, an AppImage on Linux); dir: a folder with the
	 * executable and its files.
	 */
	Target?: "portable" | "dir";
	/** The system to package for: this one by default (electron-builder makes an AppImage only on Linux). */
	Platform?: FPackagePlatform;
	/** More globs kept outside the archive (asarUnpack): the tools a packaged program carries to package others. */
	Unpack?: readonly string[];
	/** Tooling packages copied outside the archive, including build-time packages. */
	RuntimeModules?: string;
}

/** The part of electron-builder's API used (tests replace it). */
export type IPackageBuilder = (options: { projectDir: string; win?: string[]; linux?: string[]; config: Record<string, unknown>; }) => Promise<string[]>;

type IDesktopBuilderModule = { build: IPackageBuilder };

/** Folders a packaged program keeps outside the archive, where Node can still resolve tools once asar is off. */
export function PackagedModuleRoots(resourcesPath = process.resourcesPath): string[] {
	if (!resourcesPath) return [];
	const unpacked = join(resourcesPath, "app.asar.unpacked");
	return existsSync(join(unpacked, "node_modules")) ? [unpacked] : [];
}

/** The real file for a path Electron resolved through the archive: WSL and noAsar cannot read app.asar as a folder. */
export function UnpackedAsarPath(file: string): string {
	const unpacked = file.replace(/[/\\]app\.asar(?=[/\\])/, `${sep}app.asar.unpacked`);
	return unpacked !== file && existsSync(unpacked) ? unpacked : file;
}

/**
 * Resolves a package the packaged project manager carries beside its archive. Node's import from a file inside
 * app.asar does not see that folder once asar support is off (electron-builder must copy Electron's own archive).
 */
export function ResolveRuntimePackage(specifier: string, roots: readonly string[] = PackagedModuleRoots()): string {
	const require = createRequire(__filename);
	let last: unknown;
	for (const root of [undefined, ...roots]) {
		try {
			const resolved = root === undefined ? require.resolve(specifier) : require.resolve(specifier, { paths: [root] });
			return UnpackedAsarPath(resolved);
		} catch (error) {
			last = error;
		}
	}
	throw RuntimePackageError(specifier, last);
}

/** The error from a failed resolve: Node's own, or one that names the package when nothing was thrown. */
export function RuntimePackageError(specifier: string, last: unknown): Error {
	return last instanceof Error ? last : new Error(`Cannot find package '${specifier}'`);
}

/** Loads electron-builder: the package name when Node can see it, otherwise the copy next to the archive. */
export async function ImportElectronBuilder(
	load: (specifier: string) => Promise<IDesktopBuilderModule> = (specifier) => import(specifier) as Promise<IDesktopBuilderModule>,
	resolvePackage: (specifier: string) => string = ResolveRuntimePackage,
): Promise<IDesktopBuilderModule> {
	try {
		return await load("electron-builder");
	} catch (error) {
		try {
			return await load(pathToFileURL(resolvePackage("electron-builder")).href);
		} catch {
			throw error;
		}
	}
}

/** The Electron version the program is packaged with: the one the tools run on. */
export function ElectronVersion(): string {
	try {
		const require = createRequire(__filename);
		return (JSON.parse(readFileSync(require.resolve("electron/package.json"), "utf8")) as { version: string; }).version;
	}
	catch (error) {
		// A packaged program has no electron package, but it runs on Electron: the version it runs on is the one to package with.
		const running = process.versions.electron;
		if (running) return running;
		throw error;
	}
}

/** Use the installed distribution's trusted hashes to verify cached archives offline. */
export function ElectronChecksums(): Record<string, string> | undefined {
	try {
		const require = createRequire(__filename);
		return JSON.parse(readFileSync(require.resolve("electron/checksums.json"), "utf8")) as Record<string, string>;
	} catch {
		// Packaged tools can have no electron package: the downloader fetches hashes normally.
		return undefined;
	}
}

/** The system a program is packaged for by default: this one, if it is one of those. */
export function PackagePlatformOf(platform: NodeJS.Platform): FPackagePlatform {
	if (platform === "win32" || platform === "linux") return platform;
	throw new Error(`Programs are packaged for Windows and Linux only, not ${platform}`);
}

/** A file type's MIME type on Linux. */
export const MimeTypeOf = (type: FPackagedFileType): string => type.MimeType ?? `application/x-${type.Extension.toLowerCase()}`;

/** The electron-builder configuration for a program (exported for the tests and the docs). */
export function BuilderConfig(options: FPackageOptions): Record<string, unknown> {
	const icon = (extension: string): Record<string, string> => {
		if (options.Icon?.toLowerCase().endsWith(extension)) return { icon: options.Icon };
		const shared = join(options.App, "assets", `EngineIcon${extension}`);
		return existsSync(shared) ? { icon: shared } : {};
	};
	const types = options.FileTypes ?? [];
	const checksums = ElectronChecksums();
	return {
		appId: options.Id,
		productName: options.Name,
		electronVersion: ElectronVersion(),
		// force:false selects modern download options without flattening away hashes.
		...(checksums ? { electronDownload: { force: false, checksums } } : {}),
		directories: { output: options.Output },
		// The app is what the folder holds (a built site and its shell): nothing to install, no native modules to rebuild.
		npmRebuild: false,
		asar: true,
		// the native physics is loaded (process.dlopen) and run (a utility process) from files of its own, not the archive;
		// a dev build's profiler is imported as ES modules (profiler/)
		asarUnpack: ["physics-native/**", "profiler/**", ...(options.Unpack ?? [])],
		...(options.RuntimeModules ? { extraResources: [{ from: options.RuntimeModules, to: "app.asar.unpacked/node_modules", filter: ["**/*"] }] } : {}),
		// Chromium's locales but these two go: tens of megabytes less.
		electronLanguages: ["en-US", "ru"],
		extraMetadata: { version: options.Version ?? "1.0.0" },
		// (editing the .exe's resources needs Windows - or wine, on Linux)
		win: { ...icon(".ico"), signAndEditExecutable: process.platform === "win32" },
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

async function DefaultBuilder(options: Parameters<IPackageBuilder>[0]): Promise<string[]> {
	// Only when packaging: electron-builder is big, and the app may run where it isn't installed.
	const { build } = await ImportElectronBuilder();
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
export async function PackageApp(options: FPackageOptions, builder: IPackageBuilder = DefaultBuilder): Promise<string> {
	if (!existsSync(join(options.App, "package.json"))) throw new Error(`${options.App} has no package.json: nothing to package`);
	const platform = options.Platform ?? PackagePlatformOf(process.platform);
	const { Portable, Unpacked, Suffix } = Platforms[platform];
	const target = options.Target === "dir" ? "dir" : Portable;
	// In Electron (the project browser packages in its main process) fs reads an .asar as a folder, so electron-builder
	// could not copy Electron's own default_app.asar ("Invalid package"): asar support is off while it packages.
	const asar = process as { noAsar?: boolean | undefined; };
	const noAsar = asar.noAsar;
	asar.noAsar = true;
	let artifacts: string[];
	try {
		artifacts = await builder({ projectDir: resolve(options.App), [platform === "win32" ? "win" : "linux"]: [target], config: BuilderConfig(options) });
	} finally {
		asar.noAsar = noAsar;
	}
	const unpacked = join(options.Output, Unpacked);
	if (target === "dir") return join(unpacked, platform === "win32" ? `${options.Name}.exe` : options.Name);
	rmSync(unpacked, { recursive: true, force: true });
	rmSync(join(options.Output, "builder-debug.yml"), { force: true });
	rmSync(join(options.Output, "builder-effective-config.yaml"), { force: true });
	const executable = artifacts.find((artifact) => artifact.toLowerCase().endsWith(Suffix.toLowerCase()));
	if (!executable) throw new Error(`electron-builder made no ${Suffix} (it made: ${artifacts.join(", ") || "nothing"})`);
	return executable;
}

/** A Windows path as WSL sees it: C:\Games\Moon -> /mnt/c/Games/Moon. */
export function WslPath(path: string): string {
	const absolute = /^[A-Za-z]:[\\/]/.test(path) ? path : resolve(path);
	return absolute.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_drive, letter: string) => `/mnt/${letter.toLowerCase()}`);
}

/** Runs a bash script in WSL (on its stdin); resolves with its exit code and the end of its output. */
export type IWslRunner = (script: string) => Promise<{ Code: number; Output: string; }>;

function RunInWsl(script: string): Promise<{ Code: number; Output: string; }> {
	return new Promise((done) => {
		const child = spawn("wsl.exe", ["--", "bash", "-s"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
		let output = "";
		const keep = (chunk: Buffer): void => { output = (output + chunk.toString()).slice(-4000); };
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
		child.once("error", (error) => done({ Code: -1, Output: `wsl.exe did not start: ${error.message}` }));
		child.once("exit", (code) => done({ Code: code ?? -1, Output: output }));
		child.stdin.end(script);
	});
}

/**
 * Packages a Linux program on Windows: electron-builder run by WSL's Node (an AppImage needs Linux's mksquashfs),
 * on the same files through /mnt. WSL's Node is the one devops/smoke-linux.sh puts in ~/.local/node. Returns the
 * AppImage's path; electron-builder's working folders are removed as PackageApp does.
 */
export async function PackageInWsl(options: FPackageOptions, run: IWslRunner = RunInWsl): Promise<string> {
	if (!existsSync(join(options.App, "package.json"))) throw new Error(`${options.App} has no package.json: nothing to package`);
	const config = mkdtempSync(join(tmpdir(), "cse-wsl-"));
	try {
		const settings: Record<string, unknown> = { ...BuilderConfig({ ...options, Platform: "linux" }), directories: { output: WslPath(options.Output) } };
		const linux = settings["linux"] as { icon?: string; };
		if (linux.icon) linux.icon = WslPath(linux.icon);
		for (const resource of (settings["extraResources"] ?? []) as { from: string; }[]) resource.from = WslPath(resource.from);
		writeFileSync(join(config, "builder.json"), JSON.stringify(settings));
		const cli = WslPath(ResolveRuntimePackage("electron-builder/cli.js"));
		const { Code, Output } = await run([
			"set -e",
			// (only Linux's own tools on the PATH: Windows' npm would be found otherwise)
			`node="$HOME/.local/node/v${RequiredNodeVersion}/bin"`,
			`if [ ! -x "$node/node" ] || [ "$("$node/node" --version)" != "v${RequiredNodeVersion}" ]; then echo "WSL requires Node ${RequiredNodeVersion} (bash devops/smoke-linux.sh installs it)"; exit 3; fi`,
			"export PATH=\"$node:/usr/local/bin:/usr/bin:/bin\"",
			"cd /tmp",
			`node '${cli}' --linux AppImage --x64 --projectDir '${WslPath(options.App)}' --config '${WslPath(join(config, "builder.json"))}'`,
		].join("\n"));
		if (Code !== 0) throw new Error(`The Linux build in WSL failed (exit code ${Code}):\n${Output.trim()}`);
	} finally {
		rmSync(config, { recursive: true, force: true });
	}
	for (const leftover of ["linux-unpacked", "builder-debug.yml", "builder-effective-config.yaml"]) rmSync(join(options.Output, leftover), { recursive: true, force: true });
	const executable = join(options.Output, `${options.Name}.AppImage`);
	if (!existsSync(executable)) throw new Error(`The Linux build in WSL made no ${options.Name}.AppImage`);
	return executable;
}

/** @deprecated Use FPackageOptions. */
export type { FPackageOptions as PackageOptions };

/** @deprecated Use FPackagePlatform. */
export type { FPackagePlatform as PackagePlatform };

/** @deprecated Use FPackagedFileType. */
export type { FPackagedFileType as PackagedFileType };

/** @deprecated Use IWslRunner. */
export type { IWslRunner as WslRunner };

/** @deprecated Use IPackageBuilder. */
export type { IPackageBuilder as Builder };
