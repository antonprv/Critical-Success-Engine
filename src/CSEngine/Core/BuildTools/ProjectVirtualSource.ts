// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { join } from "node:path";
import {
	type FCseProject, type FProjectModule,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";
import {
	EngineModuleNames, type FModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import { RulesTargetOf, type FBuildModuleRules } from "./ModuleRulesFiles.ts";
import {
	InstalledPluginsIn, type FInstalledPlugin,
} from "./InstalledPlugins.ts";
import { ProjectComponentImports } from "./ProjectComponentFiles.ts";
import { DataUrl } from "./ProjectDataAssets.ts";
import { ReadResolvedProjectMaps } from "./ProjectMapAssets.ts";
import {
	CoreSources, EnabledPlugins, EngineModuleEntries, ModuleAllowed, PluginKey,
	type FBuildProjectRules,
} from "./ProjectModuleRules.ts";
import { CSharpProjectIn, type FResolvedProject } from "./ProjectResolution.ts";
import { InputManifestsOf, ProjectGraphics } from "./ProjectSettings.ts";
import { ProjectUiSource } from "./ProjectUiSource.ts";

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
		Id: "BakedLightingRender", Module: "BakedLighting",
		Entry: "../../Modules/Engine/BakedLighting/Source/RenderPart.ts",
	},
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

const Json = ( value: unknown ): string => JSON.stringify( value, null, 2 );

/**
 * Descriptor metadata and a loader: incompatible/disabled modules and modules
 * belonging to another thread reject without importing their entry.
 */
function ModuleSource(
	module: FProjectModule,
	from: string,
	thread?: string,
	rules?: FBuildModuleRules,
	target: FModuleRulesTarget = RulesTargetOf( "production" ),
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

/**
 * Every installed plugin's metadata, by folder name. Only enabled plugins have
 * importable modules; excluded loaders reject without referencing entry files.
 */
function PluginsSource(
	installed: readonly FInstalledPlugin[],
	project: FCseProject,
	thread?: string,
	rules?: FBuildProjectRules,
): string {
	const plugins: string[] = [];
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
function EngineRulesOf( rules?: FBuildProjectRules ): Record<string, {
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
	project: FResolvedProject,
	pluginsDirectories: string[] = [],
	thread?: string,
	rules?: FBuildProjectRules,
	bCompiledMaps = false,
): string {
	const { Directory, Project } = project;
	const modules = Project.Modules.map( ( m ) => ModuleSource(
		m,
		Directory,
		thread,
		rules?.Project.get( m.Name ),
		rules?.Target,
	) );
	const ui = ProjectUiSource( Directory, Project.Ui.Manifest );

	const graphics = ProjectGraphics( Directory );

	return [
		`export const Project = ${ Json( Project ) };`,
		`export const MapAssets = ${ Json(
			ReadResolvedProjectMaps( project, bCompiledMaps ).map( ( map ) => map.asset ),
		) };`,
		"export const Graphics "
			+ `= ${ Json( graphics ) };`,
		"export const UiComponents "
			+ `= ${ thread === undefined || thread === "Main" ? ProjectComponentImports( Directory ) : "{}" };`,
		`export const ProjectModules = [${ modules.join( ", " ) }];`,
		ui.Manifest,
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
		PluginsSource(
			InstalledPluginsIn( pluginsDirectories ), Project, thread, rules,
		),
		"export const EngineModuleRules "
			+ `= ${ Json( EngineRulesOf( rules ) ) };`,
		"export const EnabledEngineModules "
			+ `= ${ Json( rules?.EnabledEngine ?? EngineModuleNames ) };`,
		EngineLoadersSource( rules?.EnabledEngine ?? EngineModuleNames ),
		...ui.Loaders,
		"",
	].join( "\n" );
}
