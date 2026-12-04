// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	dirname, isAbsolute, join, relative, resolve, sep,
} from "node:path";
import ts from "typescript";
import {
	searchForWorkspaceRoot, type Plugin, type ViteDevServer,
} from "vite";
import {
	type FModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import { RulesTargetOf } from "./ModuleRulesFiles.ts";
import {
	InstalledPluginsIn, type FInstalledPlugin,
} from "./InstalledPlugins.ts";
import { ProjectDataHooks } from "./ProjectDataAssets.ts";
import {
	CoreSources, EnabledPlugins, EngineModuleEntries, ModuleAllowed,
	ModuleSources, ProjectRules,
	type FBuildProjectRules,
} from "./ProjectModuleRules.ts";
import { PartSource, ProjectModuleSource } from "./ProjectVirtualSource.ts";
import { RegistryPath } from "./Projects.ts";
import {
	ProjectScriptCatalog,
	ScriptCatalogSource,
	ScriptCatalogWatchScope,
} from "./ProjectScriptCatalog.ts";
import { ConfigureScriptCatalogDev } from "./ProjectScriptCatalogDev.ts";
import {
	BuildProjectScriptCatalogInWorker,
} from "./ProjectScriptCatalogThread.ts";
import type {
	CSProjectScriptCatalogRevision,
} from "./ProjectScriptCatalogRevision.ts";
import type {
	CSManagedComponentCatalogRevision,
} from "./ManagedComponentCatalog.ts";
import {
	ResolveProject, type FResolvedProject,
} from "./ProjectResolution.ts";

const EditorDirectories = [
	resolve( CoreSources, "../../Modules/Editor" ),
	resolve( CoreSources, "../../../CSEditor" ),
];

export {
	EngineParts, PartSource, ProjectModuleSource,
} from "./ProjectVirtualSource.ts";

export {
	EnabledPlugins, EngineModuleEntries, ModuleSources, ProjectRules,
	type FBuildProjectRules,
} from "./ProjectModuleRules.ts";

export {
	CSharpProjectIn, ResolveProject, type FResolvedProject,
} from "./ProjectResolution.ts";

/**
 * Brings the project the engine is built for into the build, as
 * `virtual:cse/project`: its descriptor, its modules (each entry is a dynamic
 * import, so its own chunk) and its UI documents (read on demand). CSE_PROJECT
 * chooses the project: a .cseproject, a project folder, or the name of a
 * registered project.
 */

export const ProjectVirtualId = "virtual:cse/project";
export const ScriptCatalogVirtualId = "virtual:cse/script-components";

/**
 * An engine module's part in one thread: `virtual:cse/part/<Id>` is its
 * `Part` in a build with the module, null without it (so none of its code is
 * named, and none bundled).
 */
export const PartVirtualPrefix = "virtual:cse/part/";

export interface FProjectPluginOptions {
	/** Explicit editor host; games remain the default in every mode. */
	Target?: FModuleRulesTarget["Target"];
	/** What CSE_PROJECT would say; read from the environment when absent. */
	Request?: string;
	/** The project registry; the user's when absent. */
	Registry?: string;
	/** The project built when nothing is asked for. */
	Default: string;
	/**
	 * The engine's folder: bare imports in the project's files resolve from
	 * here.
	 */
	EngineRoot?: string;
	/**
	 * Other folders whose files the project's modules use (templates): treated
	 * like the project's own.
	 */
	ImportRoots?: string[];
	/**
	 * Folders of installed engine plugins: each subfolder with a .cseplugin is
	 * a plugin (Modules/Engine).
	 */
	PluginsDirectories?: string[];
	/**
	 * The thread this build is for (the page, or a worker): other threads'
	 * modules are described but not bundled.
	 */
	Thread?: string;
	/** Opt in for the actual game dev host, not test or build consumers. */
	Warmup?: boolean;
	/**
	 * Opt in to revisioned script discovery on the persistent game dev host.
	 */
	WatchScriptCatalog?: boolean;
	/** Project-local C# catalog shared with ScriptsWasmPlugin. */
	ManagedCatalog?: CSManagedComponentCatalogRevision;
}

/** Compare Vite's resolved file IDs, independently of slashes and queries. */
const SourcePath = ( file: string ): string => (
	resolve( file.split( /[?#]/ )[0]! ).toLowerCase()
);

const InsideSource = ( file: string, directory: string ): boolean => {
	const path = SourcePath( file );
	const root = SourcePath( directory );

	const prefix = root.replace( /[\\/]$/, "" ) + sep;

	return path === root || path.startsWith( prefix );
};

function EditorToolOf( file: string ): string | undefined {
	const directory = EditorDirectories.find(
		( root ) => InsideSource( file, root ),
	);

	if ( !directory ) {
		return undefined;
	}
	const path = relative( directory, file.split( /[?#]/ )[0]! );
	const [tool, moduleName] = path.split( sep );

	return ( tool === "Modules" || tool === "Programs" ? moduleName : tool )
		|| "module directory";
}

function EditorAssetUrl( code: string, importer: string ): string | undefined {
	const file = importer.split( /[?#]/ )[0]!;
	const source = ts.createSourceFile( file, code, ts.ScriptTarget.Latest );

	const visit = ( node: ts.Node ): string | undefined => {
		if ( ts.isNewExpression( node )
			&& ts.isIdentifier( node.expression )
			&& node.expression.text === "URL"
			&& node.arguments?.length === 2 ) {
			const [url, base] = node.arguments;

			if ( url && base && ts.isStringLiteralLike( url )
				&& /^\.\.?\//.test( url.text )
				&& ts.isPropertyAccessExpression( base )
				&& base.name.text === "url"
				&& ts.isMetaProperty( base.expression )
				&& base.expression.keywordToken === ts.SyntaxKind.ImportKeyword
				&& base.expression.name.text === "meta" ) {
				const asset = resolve( dirname( file ), url.text );
				const tool = EditorToolOf( asset );

				if ( tool ) {
					return tool;
				}
			}
		}
		return ts.forEachChild( node, visit );
	};

	return visit( source );
}

/** The optional engine module a file is code of, or null. */
export function ModuleOfFile( file: string ): string | null {
	const path = SourcePath( file );

	for ( const [ module, sources ] of Object.entries( ModuleSources ) ) {
		for ( const source of sources ) {
			const prefix = source.toLowerCase();

			if ( path === prefix || path.startsWith( `${ prefix }${ sep }` ) ) {
				return module;
			}
		}
	}
	return null;
}

/** Why a project's file may not import a module's code. */
export function ModuleImportMessage(
	importer: string,
	id: string,
	module: string,
): string {
	return `${ importer } imports "${ id }", which is the engine's ${ module } `
		+ "module's, and the project's build has not that module: add it to a "
		+ `module's rules file (<Module>.Build.ts: PrivateDependencies: [ "${
			module }" ])`;
}

/**
 * The engine modules of the project a build is for (for the plugins that
 * build or copy a module's files: the C# scripts, the physics WASM...): read
 * once, when first needed.
 */
export function ProjectEngineModules(
	options: FProjectPluginOptions,
	mode: string,
): () => Promise<readonly string[]> {
	let answer: Promise<readonly string[]> | null = null;

	return () => answer ??= ( async () => {
		const project = ResolveProject(
			options.Request ?? process.env["CSE_PROJECT"],
			{
				Registry: options.Registry ?? RegistryPath(),
				Default: options.Default,
			},
		);
		const rules = await ProjectRules(
			project,
			options.PluginsDirectories ?? [],
			RulesTargetOf( mode, process.env, options.Target ),
		);

		return rules.EnabledEngine;
	} )();
}

/** Whether the project a build is for has an engine module (asked once). */
export function ProjectHasModule(
	options: FProjectPluginOptions,
	module: string,
	mode: string,
): () => Promise<boolean> {
	const modules = ProjectEngineModules( options, mode );

	return async () => ( await modules() ).includes( module );
}

/** Files Vite can transform for the selected game without executing them. */
export function ProjectWarmupFiles(
	project: FResolvedProject,
	installed: readonly FInstalledPlugin[],
	enabled: readonly FInstalledPlugin["Plugin"][],
	rules: FBuildProjectRules,
	target: FModuleRulesTarget,
): string[] {
	const files = new Set<string>( [
		resolve( CoreSources, "App.ts" ),
		resolve( CoreSources, "Workers/Orchestrator.ts" ),
	] );

	for ( const module of project.Project.Modules ) {
		if ( ModuleAllowed( module, target ) ) {
			files.add( join( project.Directory, module.Entry ) );
		}
	}
	for ( const {Folder, Plugin} of installed ) {
		if ( !enabled.includes( Plugin ) ) {
			continue;
		}
		for ( const module of Plugin.Modules ) {
			if ( ModuleAllowed( module, target ) ) {
				files.add( join( Folder, module.Entry ) );
			}
		}
	}
	for ( const {Name, Entry} of EngineModuleEntries ) {
		if ( rules.EnabledEngine.includes( Name ) ) {
			files.add( resolve( CoreSources, Entry ) );
		}
	}

	return [...files];
}

/** Static browser imports from Vite-transformed code, never runtime imports. */
function StaticImportUrls( code: string, importer: string ): string[] {
	const source = ts.createSourceFile(
		"warmup.js", code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS,
	);
	const imports: string[] = [];

	for ( const statement of source.statements ) {
		if ( !ts.isImportDeclaration( statement )
			&& !ts.isExportDeclaration( statement ) ) {
			continue;
		}
		const specifier = statement.moduleSpecifier;

		if ( !specifier || !ts.isStringLiteralLike( specifier ) ) {
			continue;
		}
		const path = specifier.text;

		if ( path.startsWith( "//" ) || !( path.startsWith( "/" )
			|| path.startsWith( "./" ) || path.startsWith( "../" ) ) ) {
			continue;
		}
		const url = new URL( path, "http://localhost" + importer );
		imports.push( decodeURI( url.pathname + url.search ) );
	}

	// Vite rewrites worker URL constructors to separate ?worker_file requests.
	// Their entrypoints and static imports must be warm before the first Play.
	const visitWorker = ( node: ts.Node ): void => {
		if ( ts.isNewExpression( node )
			&& ts.isIdentifier( node.expression )
			&& ( node.expression.text === "Worker"
				|| node.expression.text === "SharedWorker" ) ) {
			const entry = node.arguments?.[0];

			if ( entry && ts.isNewExpression( entry )
				&& ts.isIdentifier( entry.expression )
				&& entry.expression.text === "URL" ) {
				const specifier = entry.arguments?.[0];

				if ( specifier && ts.isStringLiteralLike( specifier ) ) {
					const path = specifier.text;

					if ( !path.startsWith( "//" )
						&& ( path.startsWith( "/" ) || path.startsWith( "./" )
							|| path.startsWith( "../" ) ) ) {
						const url = new URL(
							path, "http://localhost" + importer,
						);
						imports.push(
							decodeURI( url.pathname + url.search ),
						);
					}
				}
			}
		}
		ts.forEachChild( node, visitWorker );
	};
	visitWorker( source );

	return imports;
}

/** Transform the full static graph without evaluating gameplay modules. */
export async function WarmupProjectFiles(
	server: ViteDevServer,
	files: readonly string[],
	bRetry = false,
): Promise<void> {
	// Retry must not depend on the arrival of filesystem watcher events.
	// Invalidate only the owning project's server, before traversing imports.
	if ( bRetry ) {
		for ( const environment of Object.values( server.environments ) ) {
			environment.moduleGraph.invalidateAll();
		}
	}
	const pending = files.map( ( file ) => {
		const relativeFile = relative( server.config.root, file );
		const outsideRoot = relativeFile === ".."
			|| relativeFile.startsWith( ".." + sep )
			|| isAbsolute( relativeFile );
		const path = outsideRoot ? file : relativeFile;

		return ( outsideRoot ? "/@fs/" : "/" )
			+ path.split( sep ).join( "/" );
	} );
	const seen = new Set<string>();

	for ( const url of pending ) {
		if ( seen.has( url ) ) {
			continue;
		}
		seen.add( url );
		// Decode the browser-facing ID exactly as Vite
		// does before its transform middleware calls transformRequest.
		const request = url.startsWith( "/@id/" )
			? url.slice( 5 ).replace( "__x00__", "\0" ) : url;
		const transformed = await server.transformRequest( request );

		if ( !transformed ) {
			throw new Error( "Vite did not transform project module: " + url );
		}
		// Vite's waitForRequestsIdle is a one-shot initial crawl. Explicitly
		// await every static import, including those discovered after it.
		pending.push( ...StaticImportUrls( transformed.code, url ) );
	}
}

export function ProjectPlugin( options: FProjectPluginOptions ): Plugin {
	const project = ResolveProject(
		options.Request ?? process.env["CSE_PROJECT"],
		{
			Registry: options.Registry ?? RegistryPath(),
			Default: options.Default,
		},
	);
	const anchor = join( options.EngineRoot ?? process.cwd(), "index.html" );
	const directories = options.PluginsDirectories ?? [];
	const installed = InstalledPluginsIn( directories );
	const roots = [
		project.Directory,
		...( options.ImportRoots ?? [] ),
		...( options.PluginsDirectories ?? [] ),
	];
	const fromProjectOrPlugin = ( file: string | undefined ): boolean => (
		file !== undefined
			&& ( InsideSource( file, project.Directory )
				|| ( options.ImportRoots ?? [] ).some(
					( root ) => InsideSource( file, root ),
				)
				|| installed.some(
					( { Folder } ) => InsideSource( file, Folder ),
				) )
	);
	// In `vite dev` worker.plugins is not used: workers go through the main
	// pipeline, so a Thread-filtered source would also reach the GameLogic
	// worker (and reject its modules). Dev serves modules lazily, and
	// ModuleManager checks the thread before Load: no filtering needed.
	let serving = false;
	let target: FModuleRulesTarget = RulesTargetOf(
		"production",
		process.env,
		options.Target,
	);
	const enabled = EnabledPlugins(
		project.Project, installed.map( ( { Plugin } ) => Plugin ),
	);
	const entries = [
		...project.Project.Modules.map( ( module ) => ( {
			Module: module, File: join( project.Directory, module.Entry ),
		} ) ),
		...installed.flatMap( ( { Folder, Plugin } ) => Plugin.Modules.map(
			( module ) => ( {
				Module: module,
				File: join( Folder, module.Entry ),
			} ),
		) ),
	];
	/** The rules, read once per build (the flags and the virtual module). */
	let read: Promise<FBuildProjectRules> | null = null;
	const Rules = (): Promise<FBuildProjectRules> => (
		read ??= ProjectRules( project, directories, target )
	);
	const dataHooks = ProjectDataHooks( project );
	let scriptCatalog: CSProjectScriptCatalogRevision | undefined;

	return {
		...dataHooks,
		name: "cse-project",
		enforce: "pre",
		configResolved: ( config ) => {
			serving = config.command === "serve";
			target = RulesTargetOf( config.mode, process.env, options.Target );
		},
		configureServer( server ) {
			const configureDataServer = dataHooks.configureServer as (
				this: unknown,
				server: ViteDevServer,
			) => void;
			configureDataServer.call( this, server );

			if ( options.WatchScriptCatalog
				&& target.Target === "Game" && server.httpServer ) {
				scriptCatalog = ConfigureScriptCatalogDev(
					server,
					ScriptCatalogWatchScope( project, installed, target ),
					async signal => BuildProjectScriptCatalogInWorker(
						project, installed, await Rules(), signal,
					),
					"\0" + ScriptCatalogVirtualId,
					options.ManagedCatalog,
				);
			}

			if ( !options.Warmup || !serving
				|| target.Target !== "Game" || !server.httpServer ) {
				return;
			}
			let readiness:
				| { state: "preparing" }
				| { state: "ready" }
				| { state: "failed"; error: string } = { state: "preparing" };
			let warmupTask: Promise<void> | null = null;
			const warmup = ( bRetry = false ): Promise<void> => {
				readiness = { state: "preparing" };
				warmupTask = ( async () => {
					try {
						const files = ProjectWarmupFiles(
							project, installed, enabled, await Rules(), target,
						);
						await WarmupProjectFiles( server, files, bRetry );
						readiness = { state: "ready" };
						server.config.logger.info(
							"[cse-project-warmup] ready",
						);
					}
					catch ( error ) {
						const message = error instanceof Error
							? error.message : String( error );
						readiness = {
							state: "failed", error: message.slice( 0, 2048 ),
						};
						const detail = error instanceof Error
							? error.stack ?? error.message : String( error );
						server.config.logger.error(
							"[cse-project-warmup] " + detail,
						);
					}
				} )().finally( () => {
					warmupTask = null;
				} );
				return warmupTask;
			};
			server.middlewares.use( ( request, response, next ) => {
				const path = request.url?.split( "?" )[0];

				if ( path !== "/__cse/modules-ready"
					&& path !== "/__cse/modules-ready/retry" ) {
					next();
					return;
				}
				response.setHeader( "Cache-Control", "no-store" );
				response.setHeader( "Content-Type", "application/json" );
				if ( path === "/__cse/modules-ready/retry" ) {
					if ( request.method !== "POST" ) {
						response.setHeader( "Allow", "POST" );
						response.statusCode = 405;
						response.end();
						return;
					}
					if ( readiness.state !== "failed" || warmupTask ) {
						response.statusCode = 409;
						response.end( JSON.stringify( readiness ) );
						return;
					}
					void warmup( true );
					response.statusCode = 202;
					response.end( JSON.stringify( { state: "preparing" } ) );
					return;
				}
				if ( request.method !== "GET" ) {
					response.setHeader( "Allow", "GET" );
					response.statusCode = 405;
					response.end();
					return;
				}
				response.statusCode = readiness.state === "preparing" ? 202
					: readiness.state === "failed" ? 500 : 200;
				response.end( JSON.stringify( readiness ) );
			} );
			server.httpServer.once( "listening", () => {
				void warmup();
			} );
		},
		// The project may live anywhere on disk: the dev server may read it
		// (and the workspace, which listing turns off).
		config: () => ( {
			server: {fs: {
				allow: [...roots, searchForWorkspaceRoot( process.cwd() )],
			}},
		} ),
		async resolveId( id, importer ) {
			if ( id === ProjectVirtualId || id === ScriptCatalogVirtualId
				|| id.startsWith( PartVirtualPrefix ) ) {
				return `\0${ id }`;
			}
			// Bare packages resolve from the engine. File imports keep their
			// actual importer; both forms must pass the same build boundary.
			if ( fromProjectOrPlugin( importer ) ) {
				const bare = !id.startsWith( "." ) && !id.startsWith( "/" )
					&& !/^[A-Za-z]:[\\/]/.test( id );
				const resolved = await this.resolve(
					id,
					bare ? anchor : importer,
					{ skipSelf: true },
				);
				const module = resolved ? ModuleOfFile( resolved.id ) : null;

				if ( module
					&& !( await Rules() ).EnabledEngine.includes( module ) ) {
					this.error( ModuleImportMessage( importer!, id, module ) );
				}
				if ( resolved ) {
					const tool = target.Target === "Game"
						? EditorToolOf( resolved.id ) : undefined;

					if ( tool ) {
						this.error(
							`${ importer } imports "${ id }"`
							+ ` from the editor-only ${ tool }`,
						);
					}
					for ( const { Folder, Plugin } of installed ) {
						if ( InsideSource( resolved.id, Folder )
							&& !enabled.includes( Plugin ) ) {
							this.error( `${ importer } imports "${ id }" from `
								+ `disabled plugin "${ Plugin.Name }"; enable `
								+ "it "
								+ "in the project and rebuild" );
						}
					}
					const excluded = entries.find( ( entry ) => (
						SourcePath( entry.File ) === SourcePath( resolved.id )
						&& !ModuleAllowed( entry.Module, target )
					) );

					if ( excluded ) {
						this.error(
							`${ importer } imports "${ id }": module `
							+ `"${ excluded.Module.Name }" is excluded from `
							+ `the ${ target.Target }/`
							+ `${ target.Configuration } build`,
						);
					}
				}
				return resolved;
			}
			return undefined;
		},
		transform( code, id ) {
			// Vite handles relative asset URLs without a resolveId hook.
			if ( target.Target !== "Game" || !fromProjectOrPlugin( id )
				|| !code.includes( "URL" ) || !code.includes( "import" ) ) {
				return;
			}
			const tool = EditorAssetUrl( code, id );

			if ( tool ) {
				this.error(
					`${ id } references an asset from `
					+ `the editor-only ${ tool }`,
				);
			}
		},
		load: async ( id ) => {
			if ( id === "\0" + ScriptCatalogVirtualId ) {
				if ( target.Target !== "Game"
					|| ( !serving && options.Thread !== "GameLogic" ) ) {
					return ScriptCatalogSource( [] );
				}
				return ScriptCatalogSource( scriptCatalog
					? await scriptCatalog.Current()
					: ProjectScriptCatalog( project, installed, await Rules() ),
				);
			}
			if ( id.startsWith( `\0${ PartVirtualPrefix }` ) ) {
				return PartSource(
					id.slice( PartVirtualPrefix.length + 1 ),
					( await Rules() ).EnabledEngine,
				);
			}
			if ( id !== `\0${ ProjectVirtualId }` ) {
				return undefined;
			}
			return ProjectModuleSource(
				project,
				directories,
				serving ? undefined : options.Thread,
				await Rules(),
				!serving,
			);
		},
	};
}

/** @deprecated Use FProjectPluginOptions. */
export type { FProjectPluginOptions as ProjectPluginOptions };
