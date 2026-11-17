import { ProjectComponentImports } from "./ProjectComponentFiles.ts";
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	existsSync, readdirSync, readFileSync, statSync,
} from "node:fs";
import {
	dirname, join, resolve, sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import {
	searchForWorkspaceRoot, type Plugin,
} from "vite";
import { ParseInputManifest } from "../Source/Engine/Input/InputActions.ts";
import {
	DefaultGraphics,
	GraphicsPath,
	ParseGraphicsPreferences,
} from "../Source/Engine/Projects/GraphicsPreferences.ts";
import {
	ParsePlugin,
	ParseProject,
	type CsePlugin,
	type CseProject,
	type ProjectModule,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";
import {
	CheckModuleGraph,
	CoreModuleName,
	EnabledModules,
	EngineModuleNames,
	type ModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import {
	ReadModuleRules, RulesTargetOf, type ModuleRulesOf,
} from "./ModuleRulesFiles.ts";
import {
	FindProject, RegistryPath,
} from "./Projects.ts";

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

/** The optional engine modules' parts (Source/Modules/<Module>/...). */
export const EngineParts: readonly {
	Id: string; Module: string; Entry: string;
}[] = [
	{
		Id: "PhysicsPage",
		Module: "Physics",
		Entry: "Modules/Physics/PagePart.ts",
	},
	{
		Id: "PhysicsGameLogic",
		Module: "Physics",
		Entry: "Modules/Physics/GameLogicPart.ts",
	},
	{ Id: "SdfWorker", Module: "Sdf", Entry: "Modules/Sdf/WorkerPart.ts" },
	{ Id: "SdfRender", Module: "Sdf", Entry: "Modules/Sdf/RenderPart.ts" },
	{
		Id: "SdfGameLogic",
		Module: "Sdf",
		Entry: "Modules/Sdf/GameLogicPart.ts",
	},
	{
		Id: "CSharpGameLogic",
		Module: "CSharpScripting",
		Entry: "Modules/CSharpScripting/GameLogicPart.ts",
	},
	{ Id: "AudioPage", Module: "Audio", Entry: "Modules/Audio/PagePart.ts" },
	{
		Id: "CsRender",
		Module: "CSRender",
		Entry: "Modules/CSRender/RenderPart.ts",
	},
	{
		Id: "AudioGameLogic",
		Module: "Audio",
		Entry: "Modules/Audio/GameLogicPart.ts",
	},
];

export interface ResolvedProject {
	File: string;
	Directory: string;
	Project: CseProject;
}

export interface ProjectPluginOptions {
	/** Explicit editor host; games remain the default in every mode. */
	Target?: ModuleRulesTarget["Target"];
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

/** The single .cseproject of a folder. */
function DescriptorIn( directory: string ): string {
	const files = readdirSync( directory )
		.filter( ( f ) => f.endsWith( ".cseproject" ) )
		.sort();

	if ( files.length === 0 ) {
		throw new Error( `${ directory } has no .cseproject` );
	}
	if ( files.length > 1 ) {
		throw new Error(
			`${ directory } has more than one `
				+ `.cseproject: ${ files.join( ", " ) }`,
		);
	}
	return join( directory, files[0]! );
}

/**
 * The project's C# scripts: the .csproj at its root (a name), or null when it
 * has none.
 */
export function CSharpProjectIn( directory: string ): string | null {
	const files = readdirSync( directory )
		.filter( ( f ) => f.endsWith( ".csproj" ) )
		.sort();

	if ( files.length > 1 ) {
		throw new Error(
			`${ directory } has more than one .csproj: ${ files.join( ", " ) }`,
		);
	}
	return files[0] ?? null;
}

/**
 * Finds the project to build: a .cseproject, a folder holding one, a registered
 * project's name, or the default.
 */
export function ResolveProject(
	request: string | undefined,
	options: {
		Registry: string; Default: string;
	},
): ResolvedProject {
	const asked = request || options.Default;
	const path = resolve( asked );
	let file: string;

	if ( existsSync( path ) && statSync( path ).isDirectory() ) {
		file = DescriptorIn( path );
	}
	else if ( existsSync( path ) ) {
		file = path;
	}
	else {
		const registered = FindProject( options.Registry, asked );

		if ( !registered ) {
			throw new Error(
				`No project "${ asked }": not a .cseproject, not a project `
					+ `folder, and not registered in ${ options.Registry }`,
			);
		}
		file = registered.File;
	}
	return {
		File: file,
		Directory: dirname( file ),
		Project: ParseProject( readFileSync( file, "utf8" ) ),
	};
}

const Json = ( value: unknown ): string => JSON.stringify( value, null, 2 );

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

/** Whether a module can participate in this build target. */
function ModuleAllowed(
	module: ProjectModule,
	target: ModuleRulesTarget,
): boolean {
	return module.Type === "Runtime" || target.Target === "Editor"
		|| ( module.Type === "Developer" && target.Configuration === "Dev" );
}

/**
 * Descriptor metadata and a loader: incompatible/disabled modules and modules
 * belonging to another thread reject without importing their entry.
 */
function ModuleSource(
	module: ProjectModule,
	from: string,
	thread?: string,
	rules?: ModuleRulesOf,
	target: ModuleRulesTarget = RulesTargetOf( "production" ),
	enabled = true,
): string {
	const {
		Entry, ...fields
	} = module;

	// where its rules came from is the build's business, not the game's
	delete fields.Rules;
	const descriptor = rules
		? {
			...fields,
			Dependencies: [ ...rules.Public, ...rules.Private ],
			PublicDependencies: rules.Public,
			PrivateDependencies: rules.Private,
		}
		: fields;
	const here = thread === undefined
		|| module.Thread === "Any"
		|| module.Thread === thread;
	const allowed = enabled && ModuleAllowed( module, target );
	const load = !allowed
		? `Promise.reject(new Error(${ JSON.stringify(
			`${ module.Name } is excluded from this build`,
		) }))`
		: here
			? `import(${ JSON.stringify( join( from, Entry ) ) })`
			: `Promise.reject(new Error(${
				JSON.stringify( `${ module.Name
				} runs on the ${ module.Thread } thread` ) }))`;

	return `${ Json( descriptor ).slice( 0, -2 ) },\n  Load: () `
		+ `=> ${ load }\n}`;
}

/** An installed plugin: its folder and its descriptor. */
interface InstalledPlugin {
	Folder: string;
	Plugin: CsePlugin;
}

/**
 * Every installed plugin in the folders (each subfolder with a .cseplugin), by
 * folder name.
 */
function InstalledPluginsIn( directories: string[] ): InstalledPlugin[] {
	const found: InstalledPlugin[] = [];

	for ( const directory of directories.filter( ( d ) => existsSync( d ) ) ) {
		for ( const folder of readdirSync( directory ).sort() ) {
			const path = join( directory, folder );
			const file = statSync( path ).isDirectory() ? readdirSync( path )
				.find( ( f ) => f.endsWith( ".cseplugin" ) ) : undefined;

			if ( file ) {
				found.push( {
					Folder: path,
					Plugin: ParsePlugin(
						readFileSync( join( path, file ), "utf8" ),
					),
				} );
			}
		}
	}
	return found;
}

/** Where the rules of a plugin's module are kept in ProjectRulesOf. */
const PluginKey = ( plugin: string, module: string ): string => (
	`${ plugin }/${ module }`
);

/**
 * Every installed plugin's metadata, by folder name. Only enabled plugins have
 * importable modules; excluded loaders reject without referencing entry files.
 */
function PluginsSource(
	directories: string[],
	project: CseProject,
	thread?: string,
	rules?: ProjectRulesOf,
): string {
	const plugins: string[] = [];
	const installed = InstalledPluginsIn( directories );
	const enabled = EnabledPlugins(
		project,
		installed.map( ( { Plugin } ) => Plugin ),
	);

	for ( const { Folder: path, Plugin: parsed } of installed ) {
		const plugin = {
			Name: parsed.Name,
			FriendlyName: parsed.FriendlyName,
			Version: parsed.Version,
			Description: parsed.Description,
			Category: parsed.Category,
			EnabledByDefault: parsed.EnabledByDefault,
			Plugins: parsed.Plugins,
		};
		plugins.push(
			`${ Json( plugin ).slice( 0, -2 ) },\n  Modules: `
				+ `[${
					parsed
						.Modules
						.map( ( m ) => ModuleSource(
							m,
							path,
							thread,
							rules?.Plugins.get(
								PluginKey( parsed.Name, m.Name ),
							),
							rules?.Target,
							enabled.includes( parsed ),
						) )
						.join( ", " )
				}]\n}`,
		);
	}
	return `export const InstalledPlugins = [${ plugins.join( ", " ) }];`;
}

/**
 * Where a data asset sits next to the game (and where the dev server serves
 * it).
 */
const DataUrl = ( id: string ): string => `data/${ id }.csedata`;

/**
 * The project's input manifests, read now: a broken one fails the build, naming
 * it and its file.
 */
function InputManifestsOf( directory: string, project: CseProject ): Record<
	string,
	unknown
> {
	return Object.fromEntries(
		project.Input.Manifests.map( ( {
			Id, Path,
		} ) => {
			const file = join( directory, Path );

			try {
				return [Id, ParseInputManifest( readFileSync( file, "utf8" ) )];
			} catch ( error ) {
				throw new Error(
					`Input manifest "${ Id }" `
					+ `(${ file }): ${ ( error as Error ).message }`,
				);
			}
		} ),
	);
}

const CoreSources = resolve(
	dirname( fileURLToPath( import.meta.url ) ),
	"../Source",
);

const WorldPackages = ["WorldData", "WorldRuntime"].map( ( Name ) => {
	const directory = resolve( CoreSources, "../../Modules/Engine", Name );

	return {
		Name,
		Entry: join( directory, "Source", `${ Name }Module.ts` ),
		Sources: [ directory ],
	};
} );

/** Legacy source paths that belong to an installed optional engine module. */
const EnginePackageSources = Object.entries( {
	Physics: [
		"Engine/Components/Physics",
		"Engine/Services/PhysicsService.ts",
		"../../Modules/Physics",
	],
	Sdf: [
		"Engine/Components/Sdf",
		"Engine/Services/SdfService.ts",
		"../../Modules/Engine/SDF",
	],
	CSharpScripting: [
		"Engine/Components/CSharp.ts",
		"../../Modules/Scripting",
	],
	Audio: ["Engine/Services/AudioService.ts"],
	CSRender: ["../../Modules/Engine/CSRender"],
} );

const EnginePackages = EngineModuleNames.map( ( name ) => {
	const directory = join( CoreSources, "Modules", name );

	return {
		Name: name,
		Entry: name === CoreModuleName
			? join( CoreSources, "Engine", "EngineModule.ts" )
			: join( directory, `${ name }Module.ts` ),
		Sources: name === CoreModuleName ? [] : [
			directory,
			...EnginePackageSources.filter( ( [ owner ] ) => owner === name )
				.flatMap( ( [ , paths ] ) => paths.map(
					( path ) => resolve( CoreSources, path ),
				) ),
		],
	};
} );

const InstalledEnginePackages = [ ...EnginePackages, ...WorldPackages ];

/** Engine entry points with their adjacent build rules. */
export const EngineModuleEntries: readonly {
	Name: string; Entry: string;
}[] = InstalledEnginePackages.map( ( { Name, Entry } ) => ( { Name, Entry } ) );

/** Source ownership for the optional modules installed in the engine. */
export const ModuleSources: Readonly<Record<string, readonly string[]>> =
	Object.fromEntries( InstalledEnginePackages
		.filter( ( { Name } ) => Name !== CoreModuleName )
		.map( ( { Name, Sources } ) => [ Name, Sources ] ) );

/**
 * The plugins a project has on: those on by default it doesn't switch off,
 * those it switches on, and what they need (as PluginManager.Mount does at
 * startup); ones that aren't installed are left to it to report.
 */
export function EnabledPlugins(
	project: CseProject,
	installed: readonly CsePlugin[],
): CsePlugin[] {
	const wanted = new Map<string, boolean>();

	for ( const plugin of installed ) {
		if ( plugin.EnabledByDefault ) {
			wanted.set( plugin.Name, true );
		}
	}
	for ( const reference of project.Plugins ) {
		wanted.set( reference.Name, reference.Enabled );
	}
	const out: CsePlugin[] = [];
	const Enable = ( name: string ): void => {
		const plugin = installed.find( ( p ) => p.Name === name );

		if ( !plugin || out.includes( plugin ) ) {
			return;
		}
		out.push( plugin );
		for ( const reference of plugin.Plugins ) {
			if ( reference.Enabled ) {
				Enable( reference.Name );
			}
		}
	};

	for ( const [ name, enabled ] of wanted ) {
		if ( enabled ) {
			Enable( name );
		}
	}
	return out;
}

/**
 * The rules of every module a build has: the engine's, the project's, the
 * plugins'.
 */
export interface ProjectRulesOf {
	/** Target used to prepare import-free excluded module descriptors. */
	Target?: ModuleRulesTarget;
	Engine: Map<string, ModuleRulesOf>;
	Project: Map<string, ModuleRulesOf>;
	/** By "Plugin/Module". */
	Plugins: Map<string, ModuleRulesOf>;
	/**
	 * The engine's modules this build has: the core, and what the project's
	 * and its enabled plugins' modules need.
	 */
	EnabledEngine: string[];
}

/**
 * Reads engine rules and target-compatible rules from the project and enabled
 * plugins. Missing dependencies (including excluded modules) and cycles fail
 * the build, naming them. Inactive rules files are not evaluated.
 */
export async function ProjectRules(
	{ Directory, Project }: ResolvedProject,
	pluginsDirectories: string[],
	target: ModuleRulesTarget,
	engine: readonly { Name: string; Entry: string; }[] = EngineModuleEntries,
): Promise<ProjectRulesOf> {
	const rules: ProjectRulesOf = {
		Target: target,
		Engine: new Map(),
		Project: new Map(),
		Plugins: new Map(),
		EnabledEngine: [],
	};
	const nodes: { Name: string; Rules: ModuleRulesOf; }[] = [];
	const roots: string[] = [];

	for ( const { Name, Entry } of engine ) {
		const read = await ReadModuleRules(
			Name,
			Entry,
			[],
			target,
			undefined,
			false,
		);

		rules.Engine.set( Name, read );
		nodes.push( { Name, Rules: read } );
	}
	for ( const module of Project.Modules ) {
		if ( !ModuleAllowed( module, target ) ) {
			continue;
		}
		const read = await ReadModuleRules(
			module.Name,
			join( Directory, module.Entry ),
			module.Dependencies,
			target,
			module.Rules === undefined
				? undefined
				: join( Directory, module.Rules ),
		);

		rules.Project.set( module.Name, read );
		nodes.push( { Name: module.Name, Rules: read } );
		roots.push( module.Name );
	}
	const installed = InstalledPluginsIn( pluginsDirectories );
	const enabled = EnabledPlugins(
		Project,
		installed.map( ( { Plugin } ) => Plugin ),
	);

	for ( const { Folder, Plugin } of installed ) {
		if ( !enabled.includes( Plugin ) ) {
			continue;
		}
		for ( const module of Plugin.Modules ) {
			if ( !ModuleAllowed( module, target ) ) {
				continue;
			}
			const read = await ReadModuleRules(
				module.Name,
				join( Folder, module.Entry ),
				module.Dependencies,
				target,
				module.Rules === undefined
					? undefined
					: join( Folder, module.Rules ),
			);

			rules.Plugins.set( PluginKey( Plugin.Name, module.Name ), read );
			nodes.push( { Name: module.Name, Rules: read } );
			roots.push( module.Name );
		}
	}
	const errors = CheckModuleGraph( nodes );

	if ( errors.length > 0 ) {
		throw new Error(
			`The modules' rules are wrong:\n${ errors.join( "\n" ) }`,
		);
	}
	// CSRender is what every game draws with (the engine's renderer)
	const reached = EnabledModules(
		[ CoreModuleName, "CSRender", ...roots ],
		nodes,
	);

	rules.EnabledEngine = EngineModuleEntries.map( ( { Name } ) => Name )
		.filter(
			( name ) => reached.includes( name ),
		);
	// C# scripts are built only for a build that runs them
	const csharp = CSharpProjectIn( Directory );

	if ( csharp !== null
		&& !rules.EnabledEngine.includes( "CSharpScripting" ) ) {
		throw new Error(
			`The project has C# scripts (${ csharp }), but none of its `
				+ "modules depends on CSharpScripting: add it to a rules file "
				+ "(PrivateDependencies: [ \"CSharpScripting\" ], or "
				+ "\"Engine\")",
		);
	}
	return rules;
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

/** The source of a part's virtual module for a build's engine modules. */
export function PartSource( id: string, enabled: readonly string[] ): string {
	const part = EngineParts.find( ( p ) => p.Id === id );

	if ( !part ) {
		throw new Error( `No engine part "${ id }"` );
	}
	return enabled.includes( part.Module )
		? `export { Part } from ${
			JSON.stringify( join( CoreSources, part.Entry ) ) };\n`
		: "export const Part = null;\n";
}

/**
 * The engine modules' loaders, in source form: only the ones the build has,
 * so the others' code is not even named (and not bundled).
 */
function EngineLoadersSource( enabled: readonly string[] ): string {
	const loaders = EngineModuleEntries
		.filter( ( { Name } ) => enabled.includes( Name ) )
		.map( ( { Name, Entry } ) => (
			`  ${ JSON.stringify( Name ) }: () => import(${
				JSON.stringify( Entry ) })`
		) );

	return "export const EngineModuleLoaders = "
		+ `{\n${ loaders.join( ",\n" ) }\n};`;
}

/** The engine modules' dependencies, as Source/Project.ts takes them. */
function EngineRulesOf( rules?: ProjectRulesOf ): Record<string, {
	PublicDependencies: string[]; PrivateDependencies: string[];
}> {
	return Object.fromEntries( EngineModuleEntries.map( ( { Name: name } ) => {
		const read = rules?.Engine.get( name );

		return [ name, {
			PublicDependencies: read?.Public ?? [],
			PrivateDependencies: read?.Private ?? [],
		} ];
	} ) );
}

/**
 * The source of `virtual:cse/project` for a resolved project (and the engine
 * plugins installed in pluginsDirectories), with the modules' dependencies
 * from their rules when given.
 */
export function ProjectModuleSource(
	{
		Directory, Project,
	}: ResolvedProject,
	pluginsDirectories: string[] = [],
	thread?: string,
	rules?: ProjectRulesOf,
): string {
	const modules = Project.Modules.map( ( m ) => ModuleSource(
		m,
		Directory,
		thread,
		rules?.Project.get( m.Name ),
		rules?.Target,
	) );
	const manifestFile = join( Directory, Project.Ui.Manifest );
	const manifest = existsSync( manifestFile )
		? ( JSON.parse( readFileSync( manifestFile, "utf8" ) ) as {
			Documents?: {
				Id: string; Path: string; Script?: string;
			}[];
		} )
		: {};
	const documents = ( manifest.Documents
		?? [] ).map(
		( d ) => ( {
			Id: d.Id, Path: d.Path, Script: d.Script ?? "",
		} ),
	);
	const loaders = documents.map(
		( d ) => (
			`  ${
				JSON.stringify( d.Path )
			}: () => import(${
				JSON.stringify( `${ join( dirname( manifestFile ), d.Path )

				}?raw` )
			})`
		),
	);

	const graphicsFile = join( Directory, GraphicsPath );
	const graphics = existsSync( graphicsFile )
		? ParseGraphicsPreferences( readFileSync( graphicsFile, "utf8" ) )
		: DefaultGraphics;

	return [
		`export const Project = ${ Json( Project ) };`,
		"export const Graphics "
			+ `= ${ Json( graphics ) };`,
		"export const UiComponents "
			+ `= ${ thread === undefined || thread === "Main" ? ProjectComponentImports( Directory ) : "{}" };`,
		`export const ProjectModules = [${ modules.join( ", " ) }];`,
		"export const UiManifest "
			+ `= ${ Json( {
				FileVersion: 1, Documents: documents,
			} ) };`,
		"export const InputManifests "
			+ `= ${ Json( InputManifestsOf( Directory, Project ) ) };`,
		"export const DefaultInputManifest "
			+ `= ${ JSON.stringify( Project.Input.Default ) };`,
		"export const CSharpScripts "
			+ `= ${ JSON.stringify( CSharpProjectIn( Directory ) ) };`,
		"export const DataAssetUrls "
			+ `= ${
				Json(
					Object
						.fromEntries( Project.Data.map(
							( { Id } ) => [Id, DataUrl( Id )],
						) ),
				)
			};`,
		PluginsSource( pluginsDirectories, Project, thread, rules ),
		"export const EngineModuleRules "
			+ `= ${ Json( EngineRulesOf( rules ) ) };`,
		"export const EnabledEngineModules "
			+ `= ${ Json( rules?.EnabledEngine ?? EngineModuleNames ) };`,
		EngineLoadersSource( rules?.EnabledEngine ?? EngineModuleNames ),
		`const UiDocuments = {\n${ loaders.join( ",\n" ) }\n};`,
		"export function LoadUiDocument(path) {",
		"  const load = UiDocuments[path];",
		"  if (!load) return Promise.reject(new Error(`The project has no UI "
			+ "document file \"${path}\"`));",
		"  return load().then((module) => module.default);",
		"}",
		"",
	].join( "\n" );
}

/**
 * The engine modules of the project a build is for (for the plugins that
 * build or copy a module's files: the C# scripts, the physics WASM...): read
 * once, when first needed.
 */
export function ProjectEngineModules(
	options: ProjectPluginOptions,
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
	options: ProjectPluginOptions,
	module: string,
	mode: string,
): () => Promise<boolean> {
	const modules = ProjectEngineModules( options, mode );

	return async () => ( await modules() ).includes( module );
}

export function ProjectPlugin( options: ProjectPluginOptions ): Plugin {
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
	let target: ModuleRulesTarget = RulesTargetOf(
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
	let read: Promise<ProjectRulesOf> | null = null;
	const Rules = (): Promise<ProjectRulesOf> => (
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
			);
		},
		// Data assets are copied next to the game as they are (not into the
		// code): editable without a rebuild.
		generateBundle() {
			for ( const {
				Id, Path,
			} of project.Project.Data ) {
				const file = join( project.Directory, Path );
				const source = readFileSync( file, "utf8" );

				try {
					JSON.parse( source );
				} catch {
					throw new Error(
						`Data asset "${ Id }" (${ file }) is not JSON`,
					);
				}
				this.emitFile(
					{
						type: "asset", fileName: DataUrl( Id ), source,
					},
				);
			}
		},
		// In development, read from the project at every request: an edit shows
		// on reload.
		configureServer( server ) {
			server.middlewares.use( ( request, response, next ) => {
				const path = ( request.url ?? "" ).split( "?" )[0]!;
				const asset = project.Project.Data.find(
					( { Id } ) => path === `/${ DataUrl( Id ) }`,
				);

				if ( !asset ) {
					next();
					return;
				}
				response.setHeader( "Content-Type", "application/json" );
				response.end(
					readFileSync(
						join( project.Directory, asset.Path ),
						"utf8",
					),
				);
			} );
		},
	};
}
