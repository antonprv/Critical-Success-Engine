// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, join, resolve } from "node:path";

/**
 * Where a packaged or built tool looks for the engine: Core, the editor modules,
 * and (one folder above) the project templates.
 *
 * A portable .exe unpacks Electron to a temporary folder. The engine stays
 * beside the original file in Binaries/Programs, not beside that copy.
 */
export function EngineRoot(options: {
	Packaged: boolean;
	Binaries: string;
	PortableDirectory?: string | undefined;
	AppImage?: string | undefined;
	Executable: string;
	Override?: string | undefined;
}): string {
	if (options.Override) return resolve(options.Override);
	if (!options.Packaged) return resolve(options.Binaries, "..");
	const folder = options.PortableDirectory
		?? (options.AppImage ? dirname(options.AppImage) : dirname(options.Executable));
	return resolve(folder, "../..");
}

/** Templates live next to the engine folder (`src/Templates`). */
export const TemplatesDirectory = (engine: string): string => join(engine, "../Templates");

/** The Vite project that builds games and programs. */
export const CoreDirectory = (engine: string): string => join(engine, "Core");

/** The editor shell (`src/CSEditor/Programs/Editor`), one folder above the engine. */
export const EditorDirectory = (engine: string): string => join(engine, "../CSEditor/Programs/Editor");
