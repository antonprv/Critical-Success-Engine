// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

/**
 * Where the browser looks for the physics runtime - PhysicsWasmLoader.ts's
 * default URL, in dev and in the built site alike.
 */
export const PhysicsWasmUrlPrefix = "/physics-wasm/_framework/";

/**
 * Where the engine build stores the prebuilt SIMD runtime, relative to Core.
 * The layout is kept stable so Dev can serve it and production builds can copy
 * it without compiling Physics as part of project startup.
 */
export const PhysicsWasmDefaultDirectory =
	"../Binaries/Physics/Release/net10.0/browser-wasm/AppBundle/_framework";

/**
 * The build for browsers without WebAssembly SIMD (`-p:CseNoSimd=true`): the
 * main build is SIMD-only (its dotnet.js refuses to start without it), so a
 * host that lacks SIMD gets this one, whose wide math runs on FastMath.
 */
export const PhysicsWasmNoSimdUrlPrefix = "/physics-wasm-nosimd/_framework/";

/** Where the engine build stores the prebuilt no-SIMD fallback runtime. */
export const PhysicsWasmNoSimdDefaultDirectory =
	"../Binaries/PhysicsNoSimd/Release/net10.0/browser-wasm/AppBundle"
	+ "/_framework";

const ContentTypesByExtension: Record<string, string> = {
	".wasm": "application/wasm",
	".gz": "application/gzip",
	".js": "text/javascript",
	".map": "application/json",
	".json": "application/json",
};

/**
 * `PHYSICS_WASM_DIR` (absolute, or relative to the project root) overrides the
 * default location - used by the E2E tests to build against a stand-in runtime,
 * and handy for trying a physics build from somewhere else.
 */
export function ResolvePhysicsWasmDirectory(
	projectRoot: string,
	environment: NodeJS.ProcessEnv = process.env,
	configuration: "Debug" | "Release" = "Release",
): string {
	const override = environment["PHYSICS_WASM_DIR"];

	return override
		? resolve( projectRoot, override )
		: resolve( projectRoot, PhysicsWasmDefaultDirectory.replace(
			"/Release/", `/${ configuration }/`,
		) );
}

/**
 * The fallback (no SIMD) runtime's folder; `PHYSICS_WASM_NOSIMD_DIR` overrides
 * it the way `PHYSICS_WASM_DIR` does the main one.
 */
export function ResolvePhysicsWasmNoSimdDirectory(
	projectRoot: string,
	environment: NodeJS.ProcessEnv = process.env,
	configuration: "Debug" | "Release" = "Release",
): string {
	const override = environment["PHYSICS_WASM_NOSIMD_DIR"];

	return resolve(
		projectRoot,
		override || PhysicsWasmNoSimdDefaultDirectory.replace(
			"/Release/", `/${ configuration }/`,
		),
	);
}

const RequiredPhysicsRuntimeFiles = [
	"dotnet.js",
	"dotnet.boot.js",
	"dotnet.native.js",
	"dotnet.runtime.js",
	"dotnet.native.wasm.gz",
	"PhysicsBridge.wasm.gz",
	"Physics.Integration.wasm.gz",
	"CSPhysics.wasm.gz",
	"CSPhysics.Utilities.wasm.gz",
	"FastMath.wasm.gz",
] as const;

/**
 * Physics is an engine runtime, not a project build product. The engine build
 * publishes both SIMD and no-SIMD variants ahead of time; Vite only serves or
 * copies those immutable outputs. Fail before opening a preview if an
 * installation is incomplete, rather than silently omitting Physics.
 */
function ValidatePhysicsWasmRuntime(
	directory: string | undefined,
	variant: "SIMD" | "no-SIMD",
	configuration: "Debug" | "Release",
): void {
	if ( !directory ) {
		throw new Error(
			`The prebuilt Physics ${ variant } runtime has no configured path. `
				+ "Run the engine Physics build before launching this project.",
		);
	}

	const requiredFiles = configuration === "Release"
		? [...RequiredPhysicsRuntimeFiles, "aot-instances.wasm.gz"]
		: RequiredPhysicsRuntimeFiles;
	const missing = requiredFiles.filter( file => {
		try {
			const entry = statSync( join( directory, file ) );

			return !entry.isFile() || entry.size === 0;
		} catch {
			return true;
		}
	} );

	if ( missing.length > 0 ) {
		throw new Error(
			`The prebuilt Physics ${ variant } runtime is incomplete at `
				+ `"${ directory }" (missing: ${ missing.join( ", " ) }). `
				+ "Run devops/build-physics.bat (Windows) or "
				+ "devops/build-physics.sh (Linux). "
				+ "Vite never compiles Physics.",
		);
	}
}

type FPhysicsWasmMiddlewareNext = ( error?: unknown ) => void;

/**
 * Connect middleware that serves `directory` under {@link PhysicsWasmUrlPrefix}
 * (files only, never outside the directory).
 */
export function CreatePhysicsWasmMiddleware(
	directory: string,
	prefix: string = PhysicsWasmUrlPrefix,
) {
	return (
		request: Pick<IncomingMessage, "url">,
		response: Pick<ServerResponse, "setHeader"> & NodeJS.WritableStream,
		next: FPhysicsWasmMiddlewareNext,
	): void => {
		if ( !request.url?.startsWith( prefix ) ) {
			next();
			return;
		}

		const requested = decodeURIComponent(
			request.url.slice( prefix.length )
				.replace( /\?.*$/s, "" ),
		);
		const filePath = join( directory, requested );
		const relativePath = relative( directory, filePath );
		const insideDirectory = relativePath !== ""
			&& !relativePath.startsWith( ".." )
			&& !isAbsolute( relativePath );

		if ( !insideDirectory
			|| !existsSync( filePath )
			|| !statSync( filePath ).isFile() ) {
			next();
			return;
		}

		response.setHeader(
			"Content-Type",
			ContentTypesByExtension[extname( filePath )]
				?? "application/octet-stream",
		);
		createReadStream( filePath ).pipe( response );
	};
}

/**
 * Copies the physics runtime into the built site:
 * `<outDir>/<folder>/_framework`, exactly where the dev server serves it.
 */
export function CopyPhysicsWasm(
	directory: string,
	outputDirectory: string,
	folder = "physics-wasm",
): boolean {
	if ( !existsSync( directory ) ) {
		return false;
	}

	cpSync(
		directory,
		resolve( outputDirectory, folder, "_framework" ),
		{ recursive: true },
	);
	return true;
}

/**
 * Makes the prebuilt physics runtimes available at /physics-wasm/_framework/
 * and /physics-wasm-nosimd/_framework/. Dev serves the engine's Debug outputs;
 * build copies the matching Debug or Release outputs into the site. Physics
 * runtimes are compiled by the engine build pipeline, never by Vite startup.
 */
export function PhysicsWasmPlugin(
	directory: string,
	noSimdDirectory?: string,
	enabled: () => boolean | Promise<boolean> = () => true,
	configuration: "Debug" | "Release" = "Release",
): Plugin {
	let config: ResolvedConfig;

	return {
		name: "physics-wasm",

		configResolved( resolved ) {
			config = resolved;
		},

		async buildStart() {
			if ( !( await enabled() ) ) {
				return;
			}
			ValidatePhysicsWasmRuntime( directory, "SIMD", configuration );
			ValidatePhysicsWasmRuntime(
				noSimdDirectory, "no-SIMD", configuration,
			);
		},

		configureServer( server ) {
			server.middlewares.use( CreatePhysicsWasmMiddleware( directory ) );

			if ( noSimdDirectory ) {
				server.middlewares.use( CreatePhysicsWasmMiddleware(
					noSimdDirectory,
					PhysicsWasmNoSimdUrlPrefix,
				) );
			}
		},

		// a project without the Physics module (its rules files) gets none
		async writeBundle() {
			const outputDirectory = resolve( config.root, config.build.outDir );

			if ( !( await enabled() ) ) {
				config.logger.info(
					"physics-wasm: the project has no Physics module - "
						+ "nothing to copy.",
				);
				return;
			}
			ValidatePhysicsWasmRuntime( directory, "SIMD", configuration );
			ValidatePhysicsWasmRuntime(
				noSimdDirectory, "no-SIMD", configuration,
			);

			if ( !CopyPhysicsWasm( directory, outputDirectory ) ) {
				throw new Error(
					"The prebuilt Physics SIMD runtime disappeared at "
						+ `${ directory }.`,
				);
			}
			config.logger.info(
				`physics-wasm: copied ${ directory } -> ${
					resolve( outputDirectory, "physics-wasm/_framework" )
				}`,
			);

			if ( !noSimdDirectory || !CopyPhysicsWasm(
				noSimdDirectory,
				outputDirectory,
				"physics-wasm-nosimd",
			) ) {
				throw new Error(
					"The prebuilt Physics no-SIMD runtime disappeared at "
						+ `${ noSimdDirectory }.`,
				);
			}
			config.logger.info(
				`physics-wasm-nosimd: copied ${ noSimdDirectory } -> ${
					resolve(
						outputDirectory,
						"physics-wasm-nosimd/_framework",
					)
				}`,
			);
		},
	};
}
