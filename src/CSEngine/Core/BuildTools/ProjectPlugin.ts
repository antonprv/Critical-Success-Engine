// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	dirname, join, relative, resolve, sep,
} from "node:path";
import ts from "typescript";
import {
	searchForWorkspaceRoot, type Plugin,
} from "vite";
import {
	type FModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import { RulesTargetOf } from "./ModuleRulesFiles.ts";
import { InstalledPluginsIn } from "./InstalledPlugins.ts";
import { ProjectDataHooks } from "./ProjectDataAssets.ts";
import {
	CoreSources, EnabledPlugins, ModuleAllowed, ModuleSources, ProjectRules,
	type FBuildProjectRules,
} from "./ProjectModuleRules.ts";
import { PartSource, ProjectModuleSource } from "./ProjectVirtualSource.ts";
import { RegistryPath } from "./Projects.ts";
import {
	ResolveProject,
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

	return {
		name: "cse-project",
		enforce: "pre",
		configResolved: ( config ) => {
			serving = config.command === "serve";
			target = RulesTargetOf( config.mode, process.env, options.Target );
		},
		// The project may live anywhere on disk: the dev server may read it
		// (and the workspace, which listing turns off).
		config: () => ( {
			server: {fs: {
				allow: [...roots, searchForWorkspaceRoot( process.cwd() )],
			}},
		} ),
		async resolveId( id, importer ) {
			if ( id === ProjectVirtualId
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
		...ProjectDataHooks( project ),
	};
}

/** @deprecated Use FProjectPluginOptions. */
export type { FProjectPluginOptions as ProjectPluginOptions };
