// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { join, resolve, relative, isAbsolute } from "node:path";
import { existsSync } from "node:fs";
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

type FScriptsBuildResult = ReturnType<FBuildRunCommand>;
export type FBuildRunDevCommand = (
	command: string,
	args: string[],
	options: { cwd: string; encoding: "utf8"; signal: AbortSignal; },
) => Promise<FScriptsBuildResult>;

function BuildArguments(
	csproj: string,
	configuration: FScriptsBuildConfiguration,
	modules: readonly string[],
): string[] {
	const property = modules.length > 0
		? [ `-p:CSEngineModules=${ modules.join( "%3B" ) }` ]
		: [];

	return [
		"publish",
		csproj,
		"-c",
		configuration,
		"-nologo",
		"-v:q",
		...property,
	];
}

function BuildErrors( result: FScriptsBuildResult ): string | null {
	if ( result.error ) {
		return `dotnet could not run (${ result.error.message }): install the `
			+ ".NET 10 SDK and `dotnet workload install wasm-tools`";
	}
	if ( result.status !== 0 ) {
		const errors = `${ result.stdout }\n${ result.stderr }`.split( "\n" )
			.filter( ( line ) => /error/i.test( line ) );

		return errors.join( "\n" ) || "dotnet publish failed";
	}
	return null;
}

/** Never block Vite's HTTP event loop on a project-specific managed publish. */
const RunDevBuild: FBuildRunDevCommand = ( command, args, options ) => (
	new Promise( resolvePromise => {
		const child = spawn( command, args, {
			cwd: options.cwd, signal: options.signal, windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
		} );
		let stdout = "";
		let stderr = "";
		let error: Error | undefined;
		child.stdout.on( "data", ( chunk: Buffer ) => {
			stdout = ( stdout + chunk.toString() ).slice( -65536 );
		} );
		child.stderr.on( "data", ( chunk: Buffer ) => {
			stderr = ( stderr + chunk.toString() ).slice( -65536 );
		} );
		child.once( "error", failure => {
			error = failure;
		} );
		child.once( "close", status => {
			resolvePromise(
				{ status, stdout, stderr, ...( error ? { error } : {} ) },
			);
		} );
	} )
);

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
	return BuildErrors( run(
		"dotnet", BuildArguments( csproj, configuration, modules ),
		{ cwd: projectDirectory, encoding: "utf8" },
	) );
}

export interface FScriptsWasmPluginOptions {
	/** The project's folder. */
	Directory: string;
	/** Its .csproj (a name in Directory), or null: no C# scripts. */
	CSharp: string | null;
	Run?: FBuildRunCommand;
	RunDev?: FBuildRunDevCommand;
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
	let devController: AbortController | undefined;
	const ReadModules = async (): Promise<void> => {
		modules = await options.Modules!();
	};

	const BuildContracts = ( project: string ): boolean => {
		const errors = GenerateContracts( directory, true ).Errors;

		if ( errors.length === 0 ) {
			return true;
		}
		config.logger.error(
			`scripts-wasm: ${ project } was not built - the .contract files `
				+ `have problems:\n${ errors.join( "\n" ) }`,
		);
		return false;
	};
	const ReportBuild = ( project: string, errors: string | null ): boolean => {
		if ( errors ) {
			config.logger.error(
				`scripts-wasm: ${ project } did not build - the game runs `
					+ `without its C# components:\n${ errors }`,
			);
			return false;
		}
		config.logger.info(
			`scripts-wasm: built ${ project } (${ configuration })`,
		);
		return true;
	};
	const build = (): boolean => (
		csproj !== null && BuildContracts( csproj ) && ReportBuild(
			csproj,
			BuildScripts(
				directory,
				csproj,
				configuration,
				options.Run,
				modules,
			),
		)
	);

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
				server.middlewares.use( ( request, response, next ) => {
					if ( request.url?.split(
						"?",
					)[0] !== "/__cse/scripts-ready" ) {
						next();
						return;
					}
					response.setHeader( "Cache-Control", "no-store" );
					response.statusCode = 200;
					response.end( "ready" );
				} );
				return;
			}
			const project = csproj;
			const controller = new AbortController();
			devController = controller;
			let revision = 0;
			let completed = 0;
			let state: "building" | "ready" | "failed" = "building";
			let pending: Promise<void> | null = null;
			const bundle = ScriptsBundleDirectory( directory, configuration );
			const serveBundle = CreatePhysicsWasmMiddleware(
				bundle,
				ScriptsWasmUrlPrefix,
			);
			const run = options.RunDev ?? ( options.Run
				? async ( command, args, opts ) => options.Run!(
					command,
					args,
					{
						cwd: opts.cwd, encoding: opts.encoding,
					},
				)
				: RunDevBuild );
			const compile = async (): Promise<boolean> => {
				try {
					if ( options.Modules ) {
						await ReadModules();
					}
					if ( controller.signal.aborted
						|| !BuildContracts( project ) ) {
						return false;
					}
					const result = await run(
						"dotnet",
						BuildArguments( project, configuration, modules ),
						{
							cwd: directory,
							encoding: "utf8",
							signal: controller.signal,
						},
					);

					if ( controller.signal.aborted ) {
						return false;
					}
					const errors = BuildErrors( result );

					if ( errors ) {
						return ReportBuild( project, errors );
					}
					if ( !existsSync( join( bundle, "dotnet.js" ) ) ) {
						return ReportBuild(
							project,
							"the publish left no managed runtime",
						);
					}
					return ReportBuild( project, null );
				}
				catch ( error ) {
					return controller.signal.aborted
						? false
						: ReportBuild( project, String( error ) );
				}
			};
			const rebuild = (): Promise<void> => {
				revision++;
				state = "building";
				pending ??= Promise.resolve().then( async () => {
					try {
						while ( completed < revision
							&& !controller.signal.aborted ) {
							const target = revision;
							const success = await compile();
							completed = target;
							if ( completed === revision
								&& !controller.signal.aborted ) {
								state = success ? "ready" : "failed";
								if ( success && target > 1 ) {
									server.ws.send( { type: "full-reload" } );
								}
							}
						}
					}
					finally {
						// Clear ownership in the same continuation as the final
						// revision check.
						pending = null;
					}
				} );
				return pending;
			};
			server.middlewares.use( ( request, response, next ) => {
				const url = request.url?.split( "?" )[0];

				if ( url === "/__cse/scripts-ready" ) {
					response.setHeader( "Cache-Control", "no-store" );
					const status = controller.signal.aborted ? "failed" : state;
					response.statusCode = status === "ready"
						? 200
						: status === "building"
							? 202
							: 500;
					response.end( status );
					return;
				}
				if ( !url?.startsWith( ScriptsWasmUrlPrefix ) ) {
					next();
					return;
				}
				void ( async () => {
					while ( pending ) {
						await pending;
					}
					if ( response.destroyed ) {
						return;
					}
					if ( state !== "ready" || controller.signal.aborted ) {
						response.statusCode = 503;
						response.end( "Managed scripts are unavailable" );
						return;
					}
					serveBundle( request, response, next );
				} )().catch( next );
			} );
			// Vite 8 disables glob expansion for its watcher. Watch real paths.
			server.watcher.add( [
				join( directory, "Source" ),
				join( directory, project ),
			] );
			const changed = ( file: string ): void => {
				const path = relative( directory, file )
					.replaceAll( "\\", "/" );

				if ( path.startsWith( "../" ) || isAbsolute( path )
					|| /^(?:obj|bin|Binaries|Saved|Content|node_modules)\//.test(
						path,
					)
					|| path.endsWith( ".contract.cs" ) ) {
					return;
				}
				if ( path === project
					|| path.endsWith( ".cs" )
					|| ( path.startsWith( "Source/" )
						&& path.endsWith( ".contract" ) ) ) {
					if ( !controller.signal.aborted ) {
						void rebuild();
					}
				}
			};
			server.watcher.on( "change", changed );
			server.watcher.on( "add", changed );
			server.watcher.on( "unlink", changed );
			server.httpServer?.once( "close", () => controller.abort() );
			void rebuild();
		},

		closeBundle() {
			devController?.abort();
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
