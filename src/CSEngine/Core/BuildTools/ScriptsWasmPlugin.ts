// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { join, resolve } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";
import { GenerateContracts } from "./ContractsPlugin.ts";
import {
	CopyPhysicsWasm, CreatePhysicsWasmMiddleware,
} from "./PhysicsWasmPlugin.ts";

/**
 * Where the browser finds the project's C# scripts (GameLogicWorker:
 * Workers/Common/ScriptsWasmUrl.ts).
 */
export const ScriptsWasmUrlPrefix = "/scripts-wasm/_framework/";

export type FScriptsBuildConfiguration = "Debug" | "Release";

/**
 * Where `dotnet build` / `dotnet publish` of a project's scripts leaves the
 * runtime (Modules/Scripting/Sdk/CSEngine.Game.targets: Binaries/Scripts).
 */
export function ScriptsBundleDirectory(
	projectDirectory: string,
	configuration: FScriptsBuildConfiguration,
): string {
	return join(
		projectDirectory,
		"Binaries/Scripts",
		configuration,
		"net10.0/browser-wasm/AppBundle/_framework",
	);
}

export type FBuildRunCommand = (
	command: string,
	args: string[],
	options: { cwd: string; encoding: "utf8"; },
) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">;

/**
 * Publishes the scripts: Debug (dev and build:dev) keeps IL and symbols;
 * Release (`pnpm build`) is published AOT-compiled with the IL stripped.
 * `modules`: the engine modules of the build, given to MSBuild as
 * CSEngineModules (the scripts see CSE_MODULE_<NAME> constants:
 * Sdk/CSEngine.Game.targets). Returns the errors, or null when it built.
 */
export function BuildScripts(
	projectDirectory: string,
	csproj: string,
	configuration: FScriptsBuildConfiguration,
	run: FBuildRunCommand = spawnSync,
	modules: readonly string[] = [],
): string | null {
	// Publish also prepares the compressed runtime assets for an IL Dev build.
	const verb = "publish";
	// (";" is MSBuild's list separator, escaped on the command line)
	const property = modules.length > 0
		? [ `-p:CSEngineModules=${ modules.join( "%3B" ) }` ]
		: [];
	const result = run(
		"dotnet",
		[verb, csproj, "-c", configuration, "-nologo", "-v:q", ...property],
		{ cwd: projectDirectory, encoding: "utf8" },
	);

	if ( result.error ) {
		return `dotnet could not run (${ result.error.message }): install the `
			+ ".NET 10 SDK and `dotnet workload install wasm-tools`";
	}
	if ( result.status !== 0 ) {
		const errors = `${ result.stdout }\n${ result.stderr }`.split( "\n" )
			.filter( ( line ) => /error/i.test( line ) );

		return errors.join( "\n" ) || `dotnet ${ verb } failed`;
	}
	return null;
}

export interface FScriptsWasmPluginOptions {
	/** The project's folder. */
	Directory: string;
	/** Its .csproj (a name in Directory), or null: no C# scripts. */
	CSharp: string | null;
	Run?: FBuildRunCommand;
	/** The engine modules of the build (ProjectPlugin.ProjectEngineModules). */
	Modules?: () => Promise<readonly string[]>;
}

/**
 * The project's C# scripts in the game: built when the dev server starts (and
 * again, with a page reload, when a .cs file changes) or when the site is
 * built, served at /scripts-wasm/_framework/, copied into the site. A build
 * that fails is reported and the game runs without its C# components.
 */
export function ScriptsWasmPlugin(
	options: FScriptsWasmPluginOptions,
): Plugin {
	const { CSharp: csproj, Directory: directory } = options;
	let config: ResolvedConfig;
	let configuration: FScriptsBuildConfiguration = "Debug";
	let modules: readonly string[] = [];
	const ReadModules = async (): Promise<void> => {
		modules = await options.Modules!();
	};

	const build = (): boolean => {
		if ( !csproj ) {
			return false;
		}
		// the C# side of the .contract files first (this may run before the
		// contracts plugin's buildStart)
		const contracts = GenerateContracts( directory, true ).Errors;

		if ( contracts.length > 0 ) {
			config.logger.error(
				`scripts-wasm: ${ csproj } was not built - the .contract files `
					+ `have problems:\n${ contracts.join( "\n" ) }`,
			);
			return false;
		}
		const errors = BuildScripts(
			directory,
			csproj,
			configuration,
			options.Run,
			modules,
		);

		if ( errors ) {
			config.logger.error(
				`scripts-wasm: ${ csproj } did not build - the game runs `
					+ `without its C# components:\n${ errors }`,
			);
			return false;
		}
		config.logger.info(
			`scripts-wasm: built ${ csproj } (${ configuration })`,
		);
		return true;
	};

	return {
		name: "scripts-wasm",

		configResolved( resolved ) {
			config = resolved;
			configuration = resolved.command === "serve"
				|| resolved.mode === "development" ? "Debug" : "Release";
		},

		// the build's engine modules, before the scripts are built
		async buildStart() {
			if ( options.Modules ) {
				await ReadModules();
			}
		},

		async configureServer( server ) {
			if ( !csproj ) {
				return;
			}
			if ( options.Modules ) {
				await ReadModules();
			}
			build();
			server.middlewares.use( CreatePhysicsWasmMiddleware(
				ScriptsBundleDirectory( directory, configuration ),
				ScriptsWasmUrlPrefix,
			) );
			server.watcher.add( join( directory, "**/*.cs" ) );
			server.watcher.on( "change", ( file ) => {
				if ( file.endsWith( ".cs" )
					&& file.startsWith( directory )
					&& build() ) {
					server.ws.send( { type: "full-reload" } );
				}
			} );
		},

		writeBundle() {
			if ( !build() ) {
				return;
			}
			const output = resolve( config.root, config.build.outDir );
			const bundle = ScriptsBundleDirectory( directory, configuration );

			if ( CopyPhysicsWasm( bundle, output, "scripts-wasm" ) ) {
				config.logger.info(
					`scripts-wasm: copied into ${ output }/scripts-wasm`,
				);
			}
			else {
				config.logger.error(
					`scripts-wasm: the build left nothing at ${ bundle }`,
				);
			}
		},
	};
}

/** @deprecated Use FScriptsBuildConfiguration. */
export type { FScriptsBuildConfiguration as ScriptsConfiguration };

/** @deprecated Use FBuildRunCommand. */
export type { FBuildRunCommand as RunCommand };

/** @deprecated Use FScriptsWasmPluginOptions. */
export type { FScriptsWasmPluginOptions as ScriptsWasmPluginOptions };
