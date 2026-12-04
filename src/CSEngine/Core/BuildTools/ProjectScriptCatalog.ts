// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	DefaultComponentDisplayName,
} from "../Source/Engine/Core/ComponentNames.ts";
import type {
	FProjectModule,
} from "../Source/Engine/Projects/ProjectDescriptor.ts";
import type {
	FModuleRulesTarget,
} from "../Source/Engine/Modules/ModuleRules.ts";
import type {
	FScriptCatalogEntry,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus.ts";
import type { FInstalledPlugin } from "./InstalledPlugins.ts";
import {
	EnabledPlugins,
	ModuleAllowed,
	PluginKey,
	type FBuildProjectRules,
} from "./ProjectModuleRules.ts";
import type { FResolvedProject } from "./ProjectResolution.ts";
import {
	DiscoverScriptComponents,
} from "./ScriptComponentDiscovery.ts";

export type FProjectScriptComponent = FScriptCatalogEntry;

interface FSourceOwner {
	Entry: string;
	Directory: string;
	Name: string;
	Eligible: boolean;
}

const IgnoredDirectories = new Set( [
	"node_modules", "Tests", "E2E", "Content", "Saved", "Binaries",
	"Intermediate", "UIComponents",
] );

function Inside( file: string, directory: string ): boolean {
	const path = relative( directory, file );

	return !isAbsolute( path )
		&& path !== ".."
		&& !path.startsWith( ".." + sep );
}

function ScriptFiles( directory: string ): string[] {
	if ( !existsSync( directory ) ) {
		return [];
	}
	const stat = lstatSync( directory );

	if ( !stat.isDirectory() || stat.isSymbolicLink() ) {
		return [];
	}
	const files: string[] = [];

	for ( const entry of readdirSync( directory, { withFileTypes: true } ).sort(
		( a,b ) => a.name.localeCompare( b.name ),
	) ) {
		if ( entry.name.startsWith( "." )
			|| IgnoredDirectories.has( entry.name ) ) {
			continue;
		}
		const path = join( directory, entry.name );

		if ( entry.isDirectory() ) {
			files.push( ...ScriptFiles( path ) );
		}
		else if ( entry.isFile() && /\.(?:ts|js|mjs)$/.test( entry.name )
			&& !/\.(?:d|Build|contract)\.ts$/.test( entry.name ) ) {
			files.push( path );
		}
	}
	return files;
}

function SourceOwners(
	project: FResolvedProject, installed: readonly FInstalledPlugin[],
	selectedProject: ( module: FProjectModule ) => boolean,
	selectedPlugin: ( plugin: string, module: FProjectModule ) => boolean,
): FSourceOwner[] {
	const owners: FSourceOwner[] = [];
	const add = (
		folder: string, module: FProjectModule, selected: boolean,
	): void => {
		const Entry = resolve( folder, module.Entry );
		owners.push( {
			Entry, Directory: dirname( Entry ), Name: module.Name,
			Eligible: selected
				&& ( module.Thread === "GameLogic" || module.Thread === "Any" )
				&& module.LoadingPhase !== "None",
		} );
	};

	for ( const module of project.Project.Modules ) {
		add( project.Directory, module, selectedProject( module ) );
	}
	const enabled = EnabledPlugins(
		project.Project, installed.map( entry => entry.Plugin ),
	);

	for ( const { Folder, Plugin } of installed ) {
		for ( const module of Plugin.Modules ) {
			add( Folder, module,
				enabled.includes( Plugin )
					&& selectedPlugin( Plugin.Name, module ),
			);
		}
	}
	return owners;
}

function Candidates(
	file: string,
	owners: readonly FSourceOwner[],
): FSourceOwner[] {
	const direct = owners.filter( owner => owner.Entry === file );
	const containing = owners.filter(
		owner => Inside( file, owner.Directory ),
	);
	const longest = Math.max(
		...containing.map( owner => owner.Directory.length ),
	);

	return direct.length
		? direct
		: containing.filter( owner => owner.Directory.length === longest );
}

export interface FScriptCatalogWatchScope {
	Roots: readonly string[];
	Contains: ( file: string ) => boolean;
}

/** Watch the same ownership boundary, including declaration dependencies. */
export function ScriptCatalogWatchScope(
	project: FResolvedProject, installed: readonly FInstalledPlugin[],
	target: FModuleRulesTarget,
): FScriptCatalogWatchScope {
	const owners = SourceOwners(
		project, installed,
		module => ModuleAllowed( module, target ),
		( _plugin, module ) => ModuleAllowed( module, target ),
	);

	return {
		Roots: [...new Set( owners.filter( owner => owner.Eligible )
			.map( owner => owner.Directory ) )],
		Contains: file => {
			const path = resolve( file );

			if ( !/\.(?:ts|js|mjs)$/.test( path )
				|| path.endsWith( ".Build.ts" ) ) {
				return false;
			}
			return Candidates( path, owners )
				.some(
					owner => owner.Eligible
						&& !relative( owner.Directory, path )
							.split( sep )
							.some(
								part => part.startsWith( "." )
							|| IgnoredDirectories.has( part ),
							),
				);
		},
	};
}

/**
 * Ownership follows the existing module entry directories, including nested
 * exclusions.
 */
export function ProjectScriptCatalog(
	project: FResolvedProject, installed: readonly FInstalledPlugin[],
	rules: FBuildProjectRules,
): FProjectScriptComponent[] {
	const owners = SourceOwners(
		project, installed,
		module => rules.Project.has( module.Name ),
		( plugin, module ) => rules.Plugins.has(
			PluginKey( plugin, module.Name ),
		),
	);
	const paths = new Set(
		owners.filter( owner=>owner.Eligible )
			.flatMap( owner=>ScriptFiles( owner.Directory ) ),
	);
	const selected = new Map<string,FSourceOwner[]>();

	for ( const file of paths ) {
		const candidates = Candidates( file, owners );

		if ( candidates.some( owner=>owner.Eligible ) ) {
			selected.set( file,candidates );
		}
	}
	const discovery = DiscoverScriptComponents( [...selected.keys()] );
	const errors = [...discovery.Diagnostics];
	const entries: FProjectScriptComponent[] = [];
	const names = new Map<string,string>();

	for ( const component of discovery.Components ) {
		const candidates = selected.get( component.File )!;

		if ( candidates.length !== 1 ) {
			errors.push(
				"Ambiguous module ownership for "
					+component.Name
					+" in "
					+component.File,
			);
			continue;
		}
		for ( const key of new Set(
			[
				component.Name,
				DefaultComponentDisplayName( component.Name ),
				component.DisplayName
				?? DefaultComponentDisplayName( component.Name ),
				...( component.ScriptAliases ?? [] ),
			],
		) ) {
			const previous=names.get( key );

			if ( previous ) {
				errors.push(
					"Duplicate component key "
						+key
						+": "
						+previous
						+" and "
						+component.File,
				);
			}
			names.set( key,component.File );
		}
		entries.push( {
			...component, Module: candidates[0]!.Name,
			Path: relative( project.Directory, component.File )
				.replaceAll( "\\", "/" ),
		} );
	}
	if ( errors.length ) {
		throw new Error( "Component catalog failed:\n"+errors.join( "\n" ) );
	}
	return entries;
}

/**
 * Lazy imports are evaluated only by the GameLogic consumer, not by discovery.
 */
export function ScriptCatalogSource(
	entries: readonly Pick<
		FProjectScriptComponent,
		"Name" | "Module" | "File" | "Export" | "ScriptAliases"
	>[],
): string {
	return "export const Components = [\n"
		+entries.map( entry=> "{Name:"+JSON.stringify( entry.Name )+",Module:"
		+JSON.stringify( entry.Module )
			+",ScriptAliases:"+JSON.stringify( entry.ScriptAliases ?? [] )
			+",Load: async () => (await import("
			+JSON.stringify( entry.File.replaceAll( "\\","/" ) )+"))["
			+JSON.stringify( entry.Export )+"]}",
		).join( ",\n" )
		+"\n];";
}
