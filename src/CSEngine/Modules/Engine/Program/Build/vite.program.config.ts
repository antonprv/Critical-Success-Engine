import { UsesProjectQuasar } from "../../../../Core/BuildTools/ProjectComponentFiles.ts";
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { CSTablesPlugin } from "@cse/cstables/build";
import { QuasarDefines, QuasarSource } from "@cse/ui/build";
import { EngineIconsPlugin } from "../../../../Core/BuildTools/EngineIcons.ts";
import { IsHardened, ObfuscatePlugin, OutputNames, SourceMapOf, SymbolsPlugin, type FCoreBuildConfiguration } from "../../../../Core/BuildTools/BuildModes.ts";

/**
 * The build of a program made from the Program template (S6-14), in three passes like the desktop app's, into
 * CSE_OUT_DIR (the project's Binaries/Desktop/<Dev|Test|Prod>):
 *
 *   vite build --config Build/vite.program.config.ts                 the page (App/), with the project's documents
 *   vite build --config Build/vite.program.config.ts --mode main     the Electron main process (main.cjs)
 *   vite build --config Build/vite.program.config.ts --mode preload  its preload (preload.cjs: one file, sandboxed)
 *
 * CSE_PROJECT is the project's .cseproject; CSE_CONFIGURATION Dev or Prod. The package.json that makes the folder an
 * Electron app is written by the first pass. The project's tables (Resources/*.cstables) are built into its
 * Source/Generated before the page.
 */

const PackageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const Workspace = resolve(PackageDirectory, "../../..");

function Required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set: the program build is run by the tools (ProjectRunner), which set it`);
	return value;
}

interface ProjectFacts { Name: string; Manifest: string; Theme?: unknown; Version: string; }

function ReadProject(file: string): ProjectFacts {
	const raw = JSON.parse(readFileSync(file, "utf8")) as { Name: string; Version?: string; Ui?: { Manifest?: string; Theme?: unknown; }; };
	return { Name: raw.Name, Manifest: raw.Ui?.Manifest ?? "Content/UI/Ui.manifest.json", Version: raw.Version ?? "1.0.0", ...(raw.Ui?.Theme ? { Theme: raw.Ui.Theme } : {}) };
}

/** Writes the package.json Electron and electron-builder read: the program's name, version and entry. */
function PackageJson(out: string, project: ProjectFacts): Plugin {
	return {
		name: "cse-program-package",
		writeBundle(): void {
			writeFileSync(resolve(out, "package.json"), `${JSON.stringify({ name: project.Name.toLowerCase(), productName: project.Name, version: project.Version, main: "main.cjs" }, null, 2)}\n`);
		},
	};
}

export default defineConfig(({ mode }) => {
	const projectFile = Required("CSE_PROJECT");
	const out = Required("CSE_OUT_DIR");
	const projectDirectory = dirname(projectFile);
	const project = ReadProject(projectFile);
	// Dev: readable, with maps; Test and Prod: the page obfuscated, its maps beside the build (Core's BuildModes.ts)
	const configuration: FCoreBuildConfiguration = process.env["CSE_CONFIGURATION"] === "Dev" ? "Dev" : process.env["CSE_CONFIGURATION"] === "Test" ? "Test" : "Prod";
	const development = configuration === "Dev";
	const node = { target: "node22", minify: !development, sourcemap: development, outDir: out, emptyOutDir: false };
	const external = ["electron", ...builtinModules, ...builtinModules.map((name) => `node:${name}`)];
	const defines = { __CSE_PROGRAM_NAME__: JSON.stringify(project.Name), "process.env.NODE_ENV": JSON.stringify(development ? "development" : "production") };
	if (mode === "main" || mode === "preload") {
		const entry = resolve(PackageDirectory, mode === "main" ? "Shell/Main.ts" : "Shell/Preload.ts");
		return {
			configFile: false,
			define: defines,
			build: { ...node, lib: { entry, formats: ["cjs"], fileName: () => `${mode}.cjs` }, rollupOptions: { external } },
		};
	}
	const tables = existsSync(resolve(projectDirectory, "Resources")) ? [CSTablesPlugin({ Project: projectDirectory })] : [];
	return {
		root: resolve(PackageDirectory, "App"),
		// Relative paths: the program opens its page from disk (file://).
		base: "./",
		plugins: [...tables, vue(), tailwindcss(), EngineIconsPlugin(resolve(Workspace, "Core/Assets")), PackageJson(out, project), ObfuscatePlugin(configuration), SymbolsPlugin(configuration)],
		define: { ...QuasarDefines, __CSE_PROGRAM__: JSON.stringify({ Name: project.Name, Manifest: project.Manifest, ComponentsQuasar: UsesProjectQuasar(projectDirectory), ...(project.Theme ? { Theme: project.Theme } : {}) }), __DEV__: JSON.stringify(development) },
		resolve: {
			alias: [
				{ find: /^quasar$/, replacement: QuasarSource },
				{ find: "@cse-project", replacement: projectDirectory },
				// The project's code imports these; it has no node_modules of its own.
				{ find: /^@cse\/program$/, replacement: resolve(PackageDirectory, "Source/Index.ts") },
				{ find: /^@cse\/cstables$/, replacement: resolve(Workspace, "Modules/Common/CSTables/Source/Index.ts") },
				{ find: /^@cse\/ui$/, replacement: resolve(Workspace, "Modules/Engine/UI/Source/index.ts") },
				{ find: /^@cse\/solution$/, replacement: resolve(Workspace, "Modules/Editor/Solution/Source/index.ts") },
				{ find: /^@cse\/datastream$/, replacement: resolve(Workspace, "Modules/Common/DataStream/Source/Index.ts") },
				// the engine's own files a program reads (the profiler: the trace format and its analysis), not the engine
				{ find: /^@cse\/core\/Engine\/(.+)$/, replacement: `${resolve(Workspace, "Core/Source/Engine")}/$1.ts` },
			],
			dedupe: ["vue", "quasar"],
		},
		server: { fs: { allow: [Workspace, projectDirectory] } },
		build: {
			outDir: out, emptyOutDir: true, sourcemap: development || SourceMapOf(configuration), minify: IsHardened(configuration), chunkSizeWarningLimit: 8192, target: "chrome130",
			rolldownOptions: { output: OutputNames(configuration) },
		},
	};
});
