// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type FCsePlugin, type FCseProject, type FProjectModule,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";
import {
	CheckModuleGraph, CoreModuleName, EnabledModules, EngineModuleNames,
	type FModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import { ReadModuleRules, type FBuildModuleRules } from "./ModuleRulesFiles.ts";
import { InstalledPluginsIn } from "./InstalledPlugins.ts";
import { CSharpProjectIn, type FResolvedProject } from "./ProjectResolution.ts";

export const CoreSources = resolve(
	dirname( fileURLToPath( import.meta.url ) ),
	"../Source",
);

const RuntimePackageNames = [
	"WorldData", "WorldRuntime", "AIFacts", "AIExecution", "Navigation",
	"NavAir", "WorldPartition", "CompiledMaps",
	"LevelTransitions", "BakedLighting", "WorldPersistence", "MapPhysics", "Storage",
	"Save",
];
const RuntimePackages = RuntimePackageNames.map( ( Name ) => {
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

const InstalledEnginePackages = [ ...EnginePackages, ...RuntimePackages ];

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
	project: FCseProject,
	installed: readonly FCsePlugin[],
): FCsePlugin[] {
	const wanted = new Map<string, boolean>();

	for ( const plugin of installed ) {
		if ( plugin.EnabledByDefault ) {
			wanted.set( plugin.Name, true );
		}
	}
	for ( const reference of project.Plugins ) {
		wanted.set( reference.Name, reference.Enabled );
	}
	const out: FCsePlugin[] = [];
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
export interface FBuildProjectRules {
	/** Target used to prepare import-free excluded module descriptors. */
	Target?: FModuleRulesTarget;
	Engine: Map<string, FBuildModuleRules>;
	Project: Map<string, FBuildModuleRules>;
	/** By "Plugin/Module". */
	Plugins: Map<string, FBuildModuleRules>;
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
	{ Directory, Project }: FResolvedProject,
	pluginsDirectories: string[],
	target: FModuleRulesTarget,
	engine: readonly { Name: string; Entry: string; }[] = EngineModuleEntries,
): Promise<FBuildProjectRules> {
	const rules: FBuildProjectRules = {
		Target: target,
		Engine: new Map(),
		Project: new Map(),
		Plugins: new Map(),
		EnabledEngine: [],
	};
	const nodes: { Name: string; Rules: FBuildModuleRules; }[] = [];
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

/** Whether a module can participate in this build target. */
export function ModuleAllowed(
	module: FProjectModule,
	target: FModuleRulesTarget,
): boolean {
	return module.Type === "Runtime" || target.Target === "Editor"
		|| ( module.Type === "Developer" && target.Configuration === "Dev" );
}

/** Where the rules of a plugin's module are kept in FBuildProjectRules. */
export const PluginKey = ( plugin: string, module: string ): string => (
	`${ plugin }/${ module }`
);

/** @deprecated Use FBuildProjectRules. */
export type { FBuildProjectRules as ProjectRulesOf };
