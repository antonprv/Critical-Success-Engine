// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Injected by Vite's `define` (see vite.config.ts; vitest.config.ts sets it to
// true). true in `vite` / `vite build --mode development`, false in
// `vite build`. Any code guarded by `if (__DEV__)` is dead-code-eliminated in
// production builds, so debug-only dependencies never end up in the shipped
// bundle.
declare const __DEV__: boolean;

// The developer console, the cheats and the profiler's page half: on in `vite
// dev`, Dev and Test builds, off (and their code removed) in Prod ones.
declare const __CSE_CONSOLE__: boolean;


// The optional engine modules' parts, one per thread (BuildTools/
// ProjectPlugin.ts, EngineParts): the part in a build with the module, null
// without it.
declare module "virtual:cse/part/PhysicsPage" {
	export const Part:
		| typeof import( "./Modules/Physics/PagePart" ).Part
		| null;
}
declare module "virtual:cse/part/PhysicsGameLogic" {
	export const Part:
		| typeof import( "./Modules/Physics/GameLogicPart" ).Part
		| null;
}
declare module "virtual:cse/part/SdfWorker" {
	export const Part: typeof import( "./Modules/Sdf/WorkerPart" ).Part | null;
}
declare module "virtual:cse/part/SdfRender" {
	export const Part: typeof import( "./Modules/Sdf/RenderPart" ).Part | null;
}
declare module "virtual:cse/part/BakedLightingRender" {
	export const Part: typeof import( "../../Modules/Engine/BakedLighting/Source/RenderPart" ).Part
		| null;
}
declare module "virtual:cse/part/CSharpGameLogic" {
	export const Part:
		| typeof import( "./Modules/CSharpScripting/GameLogicPart" ).Part
		| null;
}
declare module "virtual:cse/part/CsRender" {
	export const Part:
		| typeof import( "./Modules/CSRender/RenderPart" ).Part
		| null;
}
declare module "virtual:cse/part/AudioPage" {
	export const Part: typeof import( "./Modules/Audio/PagePart" ).Part | null;
}
declare module "virtual:cse/part/AudioGameLogic" {
	export const Part:
		| typeof import( "./Modules/Audio/GameLogicPart" ).Part
		| null;
}
declare module "virtual:cse/part/SdfGameLogic" {
	export const Part:
		| typeof import( "./Modules/Sdf/GameLogicPart" ).Part
		| null;
}

declare module "virtual:cse/script-components" {
	export const Components: readonly import(
		"./Engine/Scenes/ScriptComponentRegistration"
	).FScriptComponentLoader[];
}

// The project the engine is built for (BuildTools/ProjectPlugin.ts).
declare module "virtual:cse/project" {
	import type { FModuleDescriptor } from "./Engine/Modules/ModuleManager";
	import type { FCseProject } from "./Engine/Projects/ProjectDescriptor";
	import type { FPluginDescriptor } from "./Engine/Modules/Plugins";
	export const Project: FCseProject;
	export const Graphics: import( "./Engine/Projects/GraphicsPreferences" ).GraphicsPreferences;
	/** The project's modules; Load fetches each one's code on demand. */
	export const ProjectModules: FModuleDescriptor[];
	export const UiComponents: Record<
		string,
		() => Promise<{ default: unknown; Quasar?: boolean; }>
	>;
	export const UiManifest: {
		FileVersion: number;
		Documents: { Id: string; Path: string; Script: string; }[];
	};
	/** A UI document's text, by its manifest path. */
	export function LoadUiDocument( path: string ): Promise<string>;
	/**
	 * The project's input manifests by Id, read at build time, and the one in
	 * use at start.
	 */
	export const InputManifests: Record<
		string,
		import( "./Engine/Input/InputActions" ).InputManifest
	>;
	export const DefaultInputManifest: string;
	/** The project's data assets by Id: data/<Id>.csedata, next to the game. */
	export const DataAssetUrls: Record<string, string>;
	export const MapAssets: readonly import( "./Engine/Scenes/CSMapLoader" ).FMapAsset[];
	/**
	 * The project's C# scripts project (the .csproj at its root), or null: its
	 * components run in the browser, built by BuildTools/ScriptsWasmPlugin.ts.
	 */
	export const CSharpScripts: string | null;
	/**
	 * The engine plugins installed: a .cseplugin in each folder of
	 * Modules/Engine.
	 */
	export const InstalledPlugins: FPluginDescriptor[];
	/** The engine modules' dependencies, from their <Name>.Build.ts files. */
	export const EngineModuleRules: Record<string, {
		PublicDependencies: string[];
		PrivateDependencies: string[];
	}>;
	/** The engine's modules this build has (the core first). */
	export const EnabledEngineModules: string[];
	/**
	 * The loaders of those modules, only those: a module the build hasn't
	 * is not named, so none of its code is bundled.
	 */
	export const EngineModuleLoaders: Record<
		string,
		FModuleDescriptor["Load"]
	>;
}
