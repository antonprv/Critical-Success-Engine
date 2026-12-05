// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { spawnSync } from "node:child_process";
import { join, resolve, relative, isAbsolute, basename } from "node:path";
import { existsSync } from "node:fs";
import type { Plugin, ResolvedConfig, WebSocketClient, WebSocketServer } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
	FScriptsCompileStatus,
} from "../Source/Engine/Projects/ProjectCompileStatus.ts";
import {
	RunDevBuild, type FBuildRunDevCommand, type FScriptsBuildResult,
} from "./ScriptsDevBuild.ts";
import { GenerateContracts } from "./ContractsPlugin.ts";
import {
	CopyPhysicsWasm, CreatePhysicsWasmMiddleware,
} from "./PhysicsWasmPlugin.ts";
import {
	ReadManagedComponentManifest, type CSManagedComponentCatalogRevision,
} from "./ManagedComponentCatalog.ts";
import { WriteManagedBuildLog } from "./ManagedBuildLog.ts";

export type { FBuildRunDevCommand } from "./ScriptsDevBuild.ts";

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
) => FScriptsBuildResult;

function BuildArguments(
	directory: string,
	csproj: string,
	configuration: FScriptsBuildConfiguration,
	modules: readonly string[],
): string[] {
	const property = modules.length > 0
		? [ `-p:CSEngineModules=${ modules.join( "%3B" ) }` ]
		: [];

	// This global property travels through the whole MSBuild reference graph.
	const cache = resolve(
		directory, "Saved/Cache/Managed", basename( csproj ),
	);
	const escaped = cache.replaceAll( "%", "%25" )
		.replaceAll( ";", "%3B" )
		.replaceAll( ",", "%2C" );

	return [
		"publish",
		csproj,
		"-c",
		configuration,
		"-nologo",
		"-v:q",
		`-p:CseGameBuildRoot=${ escaped }`,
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
	return BuildErrors( RunScriptsBuild(
		projectDirectory, csproj, configuration, run, modules,
	) );
}

function RunScriptsBuild(
	projectDirectory: string,
	csproj: string,
	configuration: FScriptsBuildConfiguration,
	run: FBuildRunCommand,
	modules: readonly string[],
): FScriptsBuildResult {
	return run(
		"dotnet",
		BuildArguments( projectDirectory, csproj, configuration, modules ),
		{ cwd: projectDirectory, encoding: "utf8" },
	);
}

export type {
	FScriptsCompileStatus,
} from "../Source/Engine/Projects/ProjectCompileStatus.ts";

function SendCompileStatus(
	request: IncomingMessage,
	response: ServerResponse,
	status: FScriptsCompileStatus,
): void {
	response.setHeader( "Cache-Control", "no-store" );
	if ( request.method !== "GET" ) {
		response.setHeader( "Allow", "GET" );
		response.statusCode = 405;
		response.end();
		return;
	}
	response.setHeader( "Content-Type", "application/json" );
	response.statusCode = 200;
	response.end( JSON.stringify( status ) );
}

type FDevCompileResult =
	| { state: "ready"; }
	| { state: "failed"; error: string; }
	| { state: "cancelled"; };

export interface FScriptsWasmPluginOptions {
	/** The project's folder. */
	Directory: string;
	/** Its .csproj (a name in Directory), or null: no C# scripts. */
	CSharp: string | null;
	Run?: FBuildRunCommand;
	RunDev?: FBuildRunDevCommand;
	/** The engine modules of the build (ProjectPlugin.ProjectEngineModules). */
	Modules?: () => Promise<readonly string[]>;
	/**
	 * Shared with ProjectPlugin: the managed half of the authoritative catalog.
	 */
	ManagedCatalog?: CSManagedComponentCatalogRevision;
	KeepsManagedPreview?: ( client: WebSocketClient ) => boolean;
}

/** Rebuilds refresh standalone documents while an embedded runtime retains state. */
export function ReloadPublishedManagedScripts(
	ws: WebSocketServer, keepsPreview?: ( client: WebSocketClient ) => boolean,
): void {
	if ( !keepsPreview ) {
		ws.send( { type: "full-reload" } );
		return;
	}
	for ( const client of ws.clients ) {
		if ( !keepsPreview( client ) ) {
			client.send( { type: "full-reload" } );
		}
	}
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

	const ContractErrors = (): string | null => {
		const errors = GenerateContracts( directory, true ).Errors;

		return errors.length === 0 ? null : errors.join( "\n" );
	};
	const RecordBuild = (
		project: string, message: string, errors: string | null,
		result?: FScriptsBuildResult,
	): void => {
		try {
			WriteManagedBuildLog( directory, project, message, errors, result );
		}
		catch ( error ) {
			config.logger.warn( `scripts-wasm: could not write Build.log: ${
				String( error ) }` );
		}
	};
	const ReportContractErrors = ( project: string, errors: string ): void => {
		RecordBuild( project, "Contract generation failed", errors );
		config.logger.error(
			`scripts-wasm: ${ project } was not built - the .contract files `
				+ `have problems:\n${ errors }`,
		);
	};
	const BuildContracts = ( project: string ): boolean => {
		const errors = ContractErrors();

		if ( errors === null ) {
			return true;
		}
		ReportContractErrors( project, errors );
		return false;
	};
	const ReportBuild = (
		project: string, errors: string | null, result?: FScriptsBuildResult,
	): boolean => {
		const message = errors === null
			? `built ${ project } (${ configuration })`
			: `${ project } did not build (${ configuration })`;
		RecordBuild( project, message, errors, result );
		if ( errors !== null ) {
			config.logger.error(
				`scripts-wasm: ${ project } did not build - the game runs `
					+ `without its C# components:\n${ errors }`,
			);
			return false;
		}
		config.logger.info(
			`scripts-wasm: ${ message }`,
		);
		return true;
	};
	const build = (): boolean => {
		if ( csproj === null || !BuildContracts( csproj ) ) {
			return false;
		}
		const result = RunScriptsBuild(
			directory,
			csproj,
			configuration,
			options.Run ?? spawnSync,
			modules,
		);
		const errors = BuildErrors( result );

		if ( errors !== null ) {
			return ReportBuild( csproj, errors, result );
		}
		if ( options.ManagedCatalog ) {
			try {
				ReadManagedComponentManifest(
					directory,
					csproj,
					configuration,
				);
			}
			catch ( error ) {
				return ReportBuild(
					csproj,
					"managed component manifest is invalid: " + String( error ),
					result,
				);
			}
		}
		return ReportBuild( csproj, null, result );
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
				options.ManagedCatalog?.SetAbsent();
				server.middlewares.use( ( request, response, next ) => {
					if ( request.url?.split( "?" )[0]
						=== "/__cse/scripts-status" ) {
						SendCompileStatus( request, response, {
							state: "absent", revision: 0, completed: 0,
							successful: 0, error: null,
						} );
						return;
					}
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
			let successful = 0;
			let failure: string | null = null;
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
			const report = (
				errors: string | null, result?: FScriptsBuildResult,
			): FDevCompileResult => {
				ReportBuild( project, errors, result );
				return errors === null
					? { state: "ready" }
					: { state: "failed", error: errors.slice( 0, 4096 ) };
			};
			const compile = async (
				target: number,
			): Promise<FDevCompileResult> => {
				try {
					if ( options.Modules ) {
						await ReadModules();
					}
					if ( controller.signal.aborted ) {
						return { state: "cancelled" };
					}
					const contractErrors = ContractErrors();

					if ( contractErrors !== null ) {
						ReportContractErrors( project, contractErrors );
						return {
							state: "failed",
							error: contractErrors.slice( 0, 4096 ),
						};
					}
					const result = await run(
						"dotnet",
						BuildArguments(
							directory, project, configuration, modules,
						),
						{
							cwd: directory,
							encoding: "utf8",
							signal: controller.signal,
						},
					);

					if ( controller.signal.aborted ) {
						return { state: "cancelled" };
					}
					const errors = BuildErrors( result );

					if ( errors ) {
						return report( errors, result );
					}
					if ( !existsSync( join( bundle, "dotnet.js" ) ) ) {
						return report(
							"the publish left no managed runtime", result,
						);
					}
					if ( options.ManagedCatalog ) {
						try {
							const catalog = ReadManagedComponentManifest(
								directory, project, configuration,
							);
							options.ManagedCatalog.Succeed( target, catalog );
						}
						catch ( error ) {
							return report(
								"managed component manifest is invalid: "
									+ String( error ),
								result,
							);
						}
					}
					return report( null, result );
				}
				catch ( error ) {
					return controller.signal.aborted
						? { state: "cancelled" }
						: report(
							String( error ) || "managed scripts did not build",
						);
				}
			};
			const rebuild = (): Promise<void> => {
				revision++;
				options.ManagedCatalog?.Begin( revision );
				state = "building";
				failure = null;
				pending ??= Promise.resolve().then( async () => {
					try {
						while ( completed < revision
							&& !controller.signal.aborted ) {
							const target = revision;
							const result = await compile( target );
							completed = target;
							const success = result.state === "ready";

							if ( success ) {
								successful = target;
								failure = null;
							}
							else if ( result.state === "failed" ) {
								// Keep diagnostics bound to the completed
								// attempt. A closed catalog ignores a late
								// completion.
								failure = result.error;
								options.ManagedCatalog?.Fail(
									target,
									result.error,
								);
							}
							if ( completed === revision
								&& !controller.signal.aborted ) {
								state = success ? "ready" : "failed";
								if ( success && target > 1 ) {
									ReloadPublishedManagedScripts( server.ws, options.KeepsManagedPreview );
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

				if ( url === "/__cse/scripts-status" ) {
					SendCompileStatus( request, response, {
						state: controller.signal.aborted ? "cancelled" : state,
						revision, completed, successful,
						error: !controller.signal.aborted && state === "failed"
							? failure : null,
					} );
					return;
				}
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
					|| /^(?:obj|bin|Binaries|Saved|Content|node_modules)\//
						.test( path )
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
			server.httpServer?.once( "close", () => {
				controller.abort();
				options.ManagedCatalog?.Close();
			} );
			void rebuild();
		},

		closeBundle() {
			devController?.abort();
			options.ManagedCatalog?.Close();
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
