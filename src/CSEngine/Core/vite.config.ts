import { QuasarSource } from "../Modules/Engine/UI/Build/QuasarBuild.mjs";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { quasar, transformAssetUrls } from "@quasar/vite-plugin";
import vue from "@vitejs/plugin-vue";
import { build, defineConfig, normalizePath } from "vite";

import { ProjectLogPlugin } from "./BuildTools/ProjectLogPlugin.ts";
import { ProjectBuildLogPlugin } from "./BuildTools/ProjectBuildLogPlugin.ts";
import { TraceSavePlugin } from "./BuildTools/TraceSavePlugin.ts";
import { EngineIconsPlugin } from "./BuildTools/EngineIcons.ts";
import {
	BuildDefines, ConfigurationOf, ObfuscatePlugin, OutputNames, SourceMapOf,
	SymbolsPlugin,
} from "./BuildTools/BuildModes.ts";
import {
	PhysicsWasmPlugin,
	ResolvePhysicsWasmDirectory,
	ResolvePhysicsWasmNoSimdDirectory,
} from "./BuildTools/PhysicsWasmPlugin.ts";
import { PhysicsNativePlugin } from "./BuildTools/PhysicsNativePlugin.ts";
import {
	CSharpProjectIn, ProjectEngineModules, ProjectHasModule, ProjectPlugin,
	ResolveProject,
} from "./BuildTools/ProjectPlugin.ts";
import { RegistryPath } from "./BuildTools/Projects.ts";
import { EditorPreviewReloadPlugin } from "./BuildTools/EditorPreviewReloadPlugin.ts";
import { ManagedCompilerPreviewPlugin, StartProjectManagedCompiler } from "./BuildTools/ManagedCompilerPreviewPlugin.ts";
import { CSProjectLogSessions } from "./BuildTools/ProjectLogSessions.ts";
import { ContractsPlugin } from "./BuildTools/ContractsPlugin.ts";
import { ScriptsWasmPlugin } from "./BuildTools/ScriptsWasmPlugin.ts";
import {
	CSManagedComponentCatalogRevision,
} from "./BuildTools/ManagedComponentCatalog.ts";

const RootDirectory = process.cwd();

/**
 * Generated outputs are never source changes, including saved benchmark builds.
 */
export const SourceWatchIgnored = [
	"**/.vs/**", "**/.git/**", "**/node_modules/**", "**/.e2e/**",
	"**/.perf/**", "**/Binaries/**", "**/obj/**", "**/bin/**",
	"**/test-results/**", "**/playwright-report/**", "**/coverage/**",
	"**/Saved/Cache/**",
];

// The prebuilt engine Physics runtimes live in Binaries outside Core.
// Dev Preview serves optimized Release; explicit Dev builds copy Debug.
// Test/Prod copy Release. Vite never compiles engine Physics
// (PHYSICS_WASM_DIR and PHYSICS_WASM_NOSIMD_DIR override the artifact paths).
/**
 * The project the engine builds when CSE_PROJECT names none: Games Sample, the
 * engine's own project, made of the templates' game modules (src/Templates),
 * whose files may import the engine like any project's.
 */
/**
 * What makes a page cross-origin isolated (`crossOriginIsolated`): its workers
 * may then share memory. `credentialless`: a resource from elsewhere still
 * loads (without credentials). The desktop shell sends the same
 * (Programs/Desktop ProjectRunner.ts).
 */
export const IsolationHeaders = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "credentialless",
};

export const ProjectOptions = {
	Default: resolve( RootDirectory, "Samples/GamesSample.cseproject" ),
	EngineRoot: RootDirectory,
	ImportRoots: [resolve( RootDirectory, "../../Templates" )],
	// Engine plugins (UI...): each folder with a .cseplugin.
	PluginsDirectories: [resolve( RootDirectory, "../Modules/Engine" )],
};

/**
 * The engine imports itself by package name (exports map), which Vite does not
 * self-resolve, so these mirror tsconfig "paths". Game scripts (the templates)
 * import the UI module's runtime by its package name; ProjectPlugin resolves
 * their imports from this project, where @cse/ui is not a dependency, so it
 * points at the sources too (the worker bundles as well: GameLogic loads the
 * project's modules). Shared with vitest.config.ts: the tests load the
 * templates, which import these.
 */
export const EngineAliases = {
	"@cse/baked-lighting": resolve(
		RootDirectory, "../Modules/Engine/BakedLighting/Source/Index.ts",
	),
	"@cse/level-transitions": resolve(
		RootDirectory, "../Modules/Engine/LevelTransitions/Source/Index.ts",
	),
	"@cse/compiled-maps": resolve(
		RootDirectory, "../Modules/Engine/CompiledMaps/Source/Index.ts",
	),
	"@cse/map-physics": resolve(
		RootDirectory, "../Modules/Engine/MapPhysics/Source/Index.ts",
	),
	"@cse/world-partition": resolve(
		RootDirectory, "../Modules/Engine/WorldPartition/Source/Index.ts",
	),
	"@cse/world-persistence": resolve(
		RootDirectory, "../Modules/Engine/WorldPersistence/Source/Index.ts",
	),
	"@cse/storage": resolve(
		RootDirectory, "../Modules/Engine/Storage/Source/Index.ts",
	),
	"@cse/save": resolve(
		RootDirectory, "../Modules/Engine/Save/Source/Index.ts",
	),
	"@cse/nav-air": resolve(
		RootDirectory, "../Modules/Engine/NavAir/Source/Index.ts",
	),
	"@cse/navigation": resolve(
		RootDirectory, "../Modules/Engine/Navigation/Source/Index.ts",
	),
	"@cse/ai-execution": resolve(
		RootDirectory, "../Modules/Engine/AIExecution/Source/Index.ts",
	),
	"@cse/ai-facts": resolve(
		RootDirectory, "../Modules/Engine/AIFacts/Source/Index.ts",
	),
	"@cse/world-runtime/collision": resolve(
		RootDirectory,
		"../Modules/Engine/WorldRuntime/Source/PhysicsPreparation.ts",
	),
	"@cse/world-runtime/entities": resolve(
		RootDirectory, "../Modules/Engine/WorldRuntime/Source/EntityAdapter.ts",
	),
	"@cse/world-runtime": resolve(
		RootDirectory, "../Modules/Engine/WorldRuntime/Source/Index.ts",
	),
	"@cse/world-data": resolve(
		RootDirectory, "../Modules/Engine/WorldData/Source/Index.ts",
	),
	"@cse/core/events": resolve(
		RootDirectory,
		"Source/Engine/Core/EventHub.ts",
	),
	"@cse/core/modules": resolve(
		RootDirectory,
		"Source/Engine/Modules/ModuleManager.ts",
	),
	"@cse/core/projects": resolve(
		RootDirectory,
		"Source/Engine/Projects/ProjectDescriptor.ts",
	),
	"@cse/core/Engine": resolve( RootDirectory, "Source/Engine" ),
	// the optional engine modules' contracts and code (a project may import
	// a module's only with the module: ProjectPlugin says so)
	"@cse/core/Modules": resolve( RootDirectory, "Source/Modules" ),
	"@cse/fastmath": resolve(
		RootDirectory,
		"../Modules/Common/FastMath/Source/Index.ts",
	),
	"@cse/datastream": resolve(
		RootDirectory,
		"../Modules/Common/DataStream/Source/Index.ts",
	),
	"@cse/di": resolve(
		RootDirectory,
		"../Modules/Common/DI/Source/Index.ts",
	),
	"@cse/task": resolve(
		RootDirectory,
		"../Modules/Common/Task/Source/Index.ts",
	),
	"@cse/scripting": resolve(
		RootDirectory,
		"../Modules/Scripting/Source/Index.ts",
	),
	// "@cse/sdf/csr" before "@cse/sdf": aliases match by prefix
	"@cse/sdf/csr": resolve(
		RootDirectory,
		"../Modules/Engine/SDF/Source/Csr/Index.ts",
	),
	"@cse/sdf": resolve(
		RootDirectory,
		"../Modules/Engine/SDF/Source/Index.ts",
	),
	"@cse/render": resolve(
		RootDirectory,
		"../Modules/Engine/CSRender/Source/Index.ts",
	),
	// three.js is CSRender's own (carried over: Vendor/three)
	"three/webgpu": resolve(
		RootDirectory,
		"../Modules/Engine/CSRender/Vendor/three/src/Three.WebGPU.js",
	),
	"three/src": resolve(
		RootDirectory,
		"../Modules/Engine/CSRender/Vendor/three/src",
	),
	"three/tsl": resolve(
		RootDirectory,
		"../Modules/Engine/CSRender/Vendor/three/src/Three.TSL.js",
	),
	"three/addons": resolve(
		RootDirectory,
		"../Modules/Engine/CSRender/Vendor/three/examples/jsm",
	),
	"@cse/ui/game": resolve(
		RootDirectory,
		"../Modules/Engine/UI/Source/Runtime/GameUiModule.ts",
	),
};

/**
 * Aliases as Vite's list: "quasar" itself resolves to Quasar's sources (as
 * @cse/ui imports Quasar file by file), so the page has one Quasar - one $q,
 * one Dark, one pop-up container - in development too (@quasar/vite-plugin
 * would serve its single-file build there); "quasar/..." paths are left alone.
 */
export const ResolveAliases = [
	{ find: /^quasar$/, replacement: "quasar/src/index.dev.js" },
	...Object.entries( EngineAliases ).map(
		( [find, replacement] ) => ( { find, replacement } ),
	),
];

/** The selected project and its managed scripts. */
function ScriptsProject() {
	const { File, Directory } = ResolveProject(
		process.env["CSE_PROJECT"],
		{ Registry: RegistryPath(), Default: ProjectOptions.Default },
	);

	return { File, Directory, CSharp: CSharpProjectIn( Directory ) };
}

/** Vite's optimizer metadata belongs to one descriptor and engine checkout. */
function ProjectDevCache( file: string ): string {
	const descriptor = realpathSync( file );
	const key = createHash( "sha256" ).update( JSON.stringify( [
		realpathSync( RootDirectory ), descriptor,
	] ) )
		.digest( "hex" );

	return resolve( dirname( descriptor ), "Saved/Cache/Vite", key );
}

export default defineConfig( ( { mode, command } ) => {
	// development: a Dev build; test: a Test build (hardened, with the
	// console); anything else: Prod (BuildModes.ts)
	const configuration = command === "serve" ? "Dev" : ConfigurationOf( mode );
	const physicsConfiguration = command === "build" && configuration === "Dev"
		? "Debug" : "Release";

	// Set by the desktop app's Build (a project's own Binaries/Dev or
	// Binaries/Prod): the output goes there, and with relative URLs, so the
	// folder can be hosted anywhere (a sub-path, a static host, an Electron
	// shell).
	const OutputDirectory = process.env["CSE_OUT_DIR"];
	const Scripts = ScriptsProject();
	const projectSource = normalizePath(
		resolve( Scripts.Directory, "Source" ),
	)
		.replace( /[.*+?^${}()|[\]\\]/g, "\\$&" );
	const ManagedCatalog = new CSManagedComponentCatalogRevision();
	const desktopLogKey = command === "serve" ? process.env["CSE_DESKTOP_LOG_KEY"] : undefined;
	const playSessions = desktopLogKey === undefined ? undefined : new CSProjectLogSessions( desktopLogKey );
	const managedProject = Scripts.CSharp;
	const managedPreview = playSessions && managedProject ? ManagedCompilerPreviewPlugin(
		playSessions, mvid => StartProjectManagedCompiler(
			Scripts.Directory, managedProject, ManagedCatalog, mvid,
		),
	) : null;

	return {
		base: OutputDirectory ? "./" : "/",
		...( command === "serve"
			? { cacheDir: ProjectDevCache( Scripts.File ) }
			: {} ),

		// `if (__DEV__) { ... }` blocks (and what they import) are removed from
		// Test and Prod bundles; `if (__CSE_CONSOLE__)` ones (the console, the
		// cheats, the profiler's page half) from Prod ones.
		define: BuildDefines( configuration ),

		plugins: [
			EditorPreviewReloadPlugin( Scripts.Directory ),
			EngineIconsPlugin( resolve( RootDirectory, "Assets" ) ),
			vue( { template: { transformAssetUrls } } ),
			// Auto-imports only the Quasar components the templates actually
			// use (q-btn, q-card, ...).
			quasar(),
			// (only for a project with the Physics module)
			PhysicsWasmPlugin(
				ResolvePhysicsWasmDirectory(
					RootDirectory,
					process.env,
					physicsConfiguration,
				),
				ResolvePhysicsWasmNoSimdDirectory(
					RootDirectory, process.env, physicsConfiguration,
				),
				ProjectHasModule( ProjectOptions, "Physics", mode ),
				physicsConfiguration,
			),
			// a desktop build: the native physics and its host
			PhysicsNativePlugin( {
				Desktop: process.env["CSE_PLATFORM"] === "Desktop",
				Enabled: ProjectHasModule( ProjectOptions, "Physics", mode ),
				Aliases: ResolveAliases,
				Development: configuration === "Dev",
				Bundle: build,
			} ),
			// One startup record for this descriptor. The shared 4790
			// receiver is not started.
			ProjectLogPlugin(
				Scripts.File, Scripts.Directory,
				playSessions,
			),
			managedPreview,
			// the developer console's traces: into the project's
			// Saved/Profiling
			TraceSavePlugin( Scripts.Directory ),
			// Test, Prod: the code obfuscated, its maps out of the build
			ObfuscatePlugin( configuration ),
			SymbolsPlugin( configuration ),
			// The project being built: CSE_PROJECT (a .cseproject, a folder or
			// a registered name), else the samples.
			ProjectPlugin( {
				...ProjectOptions, Thread: "Main", Warmup: true,
				WatchScriptCatalog: true,
				ManagedCatalog,
			} ),
			// Its .contract files: TypeScript and C# calling each other.
			ContractsPlugin( {
				Directory: Scripts.Directory,
				CSharp: Scripts.CSharp !== null,
			} ),
			// Its C# scripts (a .csproj at its root): built, served, copied.
			ScriptsWasmPlugin( {
				Directory: Scripts.Directory,
				CSharp: Scripts.CSharp,
				Modules: ProjectEngineModules( ProjectOptions, mode ),
				ManagedCatalog,
				...( managedPreview ? { KeepsManagedPreview: managedPreview.KeepsManagedPreview } : {} ),
			} ),
			// The UI plugin draws UI documents on the page with the toolkit's
			// styles (its Tailwind kit too).
			tailwindcss(),
			ProjectBuildLogPlugin( Scripts.Directory, Scripts.File ),
		],

		resolve: {
			alias: [
				{ find: /^quasar$/, replacement: QuasarSource },
				...ResolveAliases,
			],
			dedupe: ["vue", "quasar"],
		},

		// @Inject( IContract ) fields: TypeScript's own (legacy) decorators.
		oxc: {
			decorator: { legacy: true },
			// Add the selected project's JavaScript to Vite's TS/JSX filter.
			include: [
				/\.(m?ts|[jt]sx)$/,
				new RegExp( `^${ projectSource }/.*\\.[cm]?js$` ),
			],
			exclude: [],
		},

		// Models/textures/environments imported from TS get hashed into the
		// output, like any other asset.
		assetsInclude: [
			"**/*.glb",
			"**/*.gltf",
			"**/*.env",
			"**/*.dds",
		],

		// Workers are ES modules (`new Worker(url, { type: "module" })`) and
		// use dynamic import() (dotnet.js, the renderer's chunks), which Vite's
		// default "iife" worker format cannot bundle.
		worker: {
			format: "es",
			// The game logic worker loads the project's modules.
			plugins: () => (
				[
					ProjectPlugin( { ...ProjectOptions, Thread: "GameLogic" } ),
					ObfuscatePlugin( configuration ),
				]
			),
			rolldownOptions: { output: OutputNames( configuration ) },
		},

		build: {
			// Matches Core.esproj's <BuildOutputFolder> and what CI uploads.
			outDir: OutputDirectory
				? resolve( OutputDirectory )
				: resolve( RootDirectory, "../Binaries/Core" ),
			emptyOutDir: true,
			target: "es2022",
			// Dev keeps maps; Test and Prod move hidden maps beside the build.
			sourcemap: SourceMapOf( configuration ),
			reportCompressedSize: false,
			rolldownOptions: {
				// The game's page (the UI toolkit and its gallery are the UI
				// module: Modules/Engine/UI). The key names the entry chunk
				// (index-<hash>.js).
				input: {
					index: resolve( RootDirectory, "index.html" ),
				},
				// The "plugin took 99% of the build" hint is noise for a build
				// dominated by one big dependency.
				checks: { pluginTimings: false },
				// Test, Prod: files named by their hash alone
				output: OutputNames( configuration ),
			},
		},

		// cross-origin isolated, as the desktop shell serves a game: the
		// workers may share memory (SharedArrayBuffer) here too - the dev
		// server, the preview and the perf harness on it
		server: {
			host: "127.0.0.1",
			port: 5173,
			strictPort: true,
			headers: IsolationHeaders,
			watch: {
				ignored: SourceWatchIgnored,
			},
		},

		preview: {
			host: "127.0.0.1",
			port: 4173,
			strictPort: true,
			headers: IsolationHeaders,
		},
	};
} );
