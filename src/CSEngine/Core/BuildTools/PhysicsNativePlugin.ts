// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
	AliasOptions, InlineConfig, Plugin, ResolvedConfig,
} from "vite";

/** Where a desktop build keeps the native physics: the library and its host. */
export const PhysicsNativeFolder = "physics-native";

/**
 * The host's file in {@link PhysicsNativeFolder} (Electron's utility process
 * runs it).
 */
export const PhysicsHostFile = "physics-host.mjs";

/**
 * The library NativeAOT publishes for this machine's system (Modules/Physics/
 * Native: dotnet publish -c Release -r win-x64 / linux-x64), relative to Core.
 */
export function PhysicsNativeLibrary(
	platform: NodeJS.Platform = process.platform,
): { Path: string; File: string; } | null {
	const [runtime, file] = platform === "win32"
		? ["win-x64", "PhysicsBridge.dll"]
		: platform === "linux"
			? ["linux-x64", "PhysicsBridge.so"]
			: [null, null];

	return runtime
		? {
			Path: "../Binaries/PhysicsNative/Release/net10.0/"
				+ `${ runtime }/publish/${ file }`,
			File: file!,
		}
		: null;
}

/** What the plugin needs to know of the build it is in. */
export interface FPhysicsNativePluginOptions {
	/** Only a desktop build (CSE_PLATFORM=Desktop) has it. */
	Desktop: boolean;
	/** The project has the Physics module. */
	Enabled: () => boolean | Promise<boolean>;
	/** The engine's aliases: the host is bundled with the engine's sources. */
	Aliases: AliasOptions;
	Development: boolean;
	/** The library (null: none for this system). */
	Library?: { Path: string; File: string; } | null;
	/** Bundles the host: vite's build (the tests give their own). */
	Bundle: ( config: InlineConfig ) => Promise<unknown>;
}

/**
 * The native physics for a desktop build: the library copied into
 * <site>/physics-native, and PhysicsHost (PhysicsWorker.ts on it, for
 * Electron's utility process) bundled next to it as one ES module for Node. No
 * library published here: the desktop game runs the WebAssembly physics, as
 * the browser does.
 */
export function PhysicsNativePlugin(
	options: FPhysicsNativePluginOptions,
): Plugin {
	let config: ResolvedConfig;

	return {
		name: "physics-native",

		configResolved( resolved ) {
			config = resolved;
		},

		async writeBundle() {
			if ( !options.Desktop || options.Development
				|| !( await options.Enabled() ) ) {
				return;
			}
			const library = options.Library === undefined
				? PhysicsNativeLibrary()
				: options.Library;
			const source = library
				? resolve( config.root, library.Path )
				: null;

			if ( !library || !existsSync( source! ) ) {
				config.logger.info(
					"physics-native: no native physics library for this "
						+ "system - the desktop game runs the WebAssembly "
						+ "physics.",
				);
				return;
			}
			const folder = resolve(
				config.root,
				config.build.outDir,
				PhysicsNativeFolder,
			);

			mkdirSync( folder, { recursive: true } );
			copyFileSync( source!, join( folder, library.File ) );
			await options.Bundle( {
				configFile: false,
				root: config.root,
				logLevel: "warn",
				resolve: { alias: options.Aliases },
				define: { __DEV__: JSON.stringify( options.Development ) },
				ssr: { noExternal: true, target: "node" },
				build: {
					ssr: resolve(
						config.root,
						"Source/Workers/PhysicsHostMain.ts",
					),
					outDir: folder,
					emptyOutDir: false,
					target: "node22",
					minify: !options.Development,
					rollupOptions: {
						output: {
							format: "es",
							entryFileNames: PhysicsHostFile,
							inlineDynamicImports: true,
						},
					},
				},
			} );
			config.logger.info(
				`physics-native: ${ library.File } and ${ PhysicsHostFile } `
					+ `-> ${ folder }`,
			);
		},
	};
}

/** @deprecated Use FPhysicsNativePluginOptions. */
export type { FPhysicsNativePluginOptions as PhysicsNativeOptions };
