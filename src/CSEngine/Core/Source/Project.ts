// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CSharpScripts,
	EnabledEngineModules,
	EngineModuleLoaders,
	EngineModuleRules,
	InstalledPlugins as Discovered,
	Project,
	ProjectModules,
} from "virtual:cse/project";
import {
	EModuleLoadingPhase,
	EModuleThread,
	EModuleType,
	type FModuleDescriptor,
} from "./Engine/Modules/ModuleManager";
import type {
	FPluginDescriptor,
	FProjectDescriptor,
} from "./Engine/Modules/Plugins";

/**
 * An engine module's dependencies, from its rules file
 * (Engine/Engine.Build.ts).
 */
const EngineDependencies = ( name: string ): Pick<
	FModuleDescriptor,
	"Dependencies" | "PublicDependencies" | "PrivateDependencies"
> => {
	const rules = EngineModuleRules[name]!;

	return {
		Dependencies: [
			...rules.PublicDependencies,
			...rules.PrivateDependencies,
		],
		PublicDependencies: rules.PublicDependencies,
		PrivateDependencies: rules.PrivateDependencies,
	};
};

/** An engine module's descriptor: in every thread, first of all. */
const EngineModule = (
	name: string,
	load: FModuleDescriptor["Load"],
): FModuleDescriptor => ( {
	Name: name,
	Type: EModuleType.Runtime,
	LoadingPhase: EModuleLoadingPhase.EarliestPossible,
	Thread: EModuleThread.Any,
	...EngineDependencies( name ),
	Load: load,
} );

/**
 * The engine's modules this build has (the project's rules files say which:
 * BuildTools/ProjectPlugin.ts), registered in every thread before the
 * project's. A module the build hasn't is not here, nor its code: the build
 * gives no loader for it.
 */
export const EngineModules: FModuleDescriptor[] = EnabledEngineModules.map(
	( name ) => EngineModule( name, EngineModuleLoaders[name]! ),
);

/**
 * The project being built (CSE_PROJECT; see BuildTools/ProjectPlugin.ts): its
 * primary module is the game.
 */
export const GameProject: FProjectDescriptor = {
	Name: Project.Name,
	Modules: ProjectModules,
	Plugins: Project.Plugins,
};

/**
 * Installed plugins: every Modules/Engine/<Plugin>/<Plugin>.cseplugin (as
 * Unreal finds .uplugin files); the project enables some.
 */
export const InstalledPlugins: FPluginDescriptor[] = Discovered;

/** Whether the project has C# scripts (components written in C#). */
export const HasCSharpScripts: boolean = CSharpScripts !== null;
