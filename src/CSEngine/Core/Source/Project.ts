// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CSharpScripts,
	EngineModuleRules,
	InstalledPlugins as Discovered,
	Project,
	ProjectModules,
} from "virtual:cse/project";
import {
	LoadingPhase,
	ModuleThread,
	ModuleType,
	type ModuleDescriptor,
} from "./Engine/Modules/ModuleManager";
import type {
	PluginDescriptor,
	ProjectDescriptor,
} from "./Engine/Modules/Plugins";

/**
 * An engine module's dependencies, from its rules file
 * (Engine/Engine.Build.ts).
 */
const EngineDependencies = ( name: string ): Pick<
	ModuleDescriptor,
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

/** The engine's modules, registered in every thread before the project's. */
export const EngineModules: ModuleDescriptor[] = [
	{
		Name: "Engine",
		Type: ModuleType.Runtime,
		LoadingPhase: LoadingPhase.EarliestPossible,
		Thread: ModuleThread.Any,
		...EngineDependencies( "Engine" ),
		Load: () => import( "./Engine/EngineModule" ),
	},
];

/**
 * The project being built (CSE_PROJECT; see BuildTools/ProjectPlugin.ts): its
 * primary module is the game.
 */
export const GameProject: ProjectDescriptor = {
	Name: Project.Name,
	Modules: ProjectModules,
	Plugins: Project.Plugins,
};

/**
 * Installed plugins: every Modules/Engine/<Plugin>/<Plugin>.cseplugin (as
 * Unreal finds .uplugin files); the project enables some.
 */
export const InstalledPlugins: PluginDescriptor[] = Discovered;

/** Whether the project has C# scripts (components written in C#). */
export const HasCSharpScripts: boolean = CSharpScripts !== null;
