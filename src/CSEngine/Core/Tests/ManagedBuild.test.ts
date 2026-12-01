// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plugin, UserConfig } from "vite";
import {
	PhysicsWasmPlugin,
	ResolvePhysicsWasmDirectory,
	ResolvePhysicsWasmNoSimdDirectory,
} from "../BuildTools/PhysicsWasmPlugin";

vi.mock( "node:child_process", async ( importOriginal ) => ( {
	...await importOriginal<typeof import( "node:child_process" )>(),
	spawnSync: vi.fn(),
} ) );

let sandbox = "";

beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "physics-managed-" ) );
	vi.mocked( spawnSync ).mockReset();
} );

afterEach( () => {
	rmSync( sandbox, { recursive: true, force: true } );
	vi.restoreAllMocks();
	vi.resetModules();
	vi.unstubAllEnvs();
} );

function MakeRuntime( name: string ): string {
	const directory = join( sandbox, name );
	mkdirSync( directory, { recursive: true } );

	for ( const file of [
		"dotnet.js",
		"dotnet.boot.js",
		"dotnet.native.js",
		"dotnet.runtime.js",
		"dotnet.native.wasm.gz",
		"aot-instances.wasm.gz",
		"PhysicsBridge.wasm.gz",
		"Physics.Integration.wasm.gz",
		"CSPhysics.wasm.gz",
		"CSPhysics.Utilities.wasm.gz",
		"FastMath.wasm.gz",
	] ) {
		writeFileSync( join( directory, file ), "prebuilt" );
	}

	return directory;
}

describe( "prebuilt Physics runtime selection", () => {
	it(
		"uses the requested configuration and preserves explicit "
			+ "runtime overrides",
		() => {
			expect( ResolvePhysicsWasmDirectory( "/repo/Core", {}, "Debug" ) )
				.toContain( resolve( "/repo/Binaries/Physics/Debug" ) );
			expect(
				ResolvePhysicsWasmNoSimdDirectory( "/repo/Core", {}, "Debug" ),
			)
				.toContain( resolve( "/repo/Binaries/PhysicsNoSimd/Debug" ) );
			expect( ResolvePhysicsWasmDirectory( "/repo/Core",
				{ PHYSICS_WASM_DIR: "fixture" }, "Debug" ) )
				.toBe( resolve( "/repo/Core", "fixture" ) );
		} );

	it(
		"requires both complete prebuilt runtimes when Physics is enabled",
		async () => {
			const plugin = PhysicsWasmPlugin(
				MakeRuntime( "simd" ),
				join( sandbox, "missing-no-simd" ),
			);

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects
				.toThrow( /prebuilt Physics no-SIMD runtime is incomplete/i );
		} );

	it(
		"rejects a runtime with a missing managed Physics dependency",
		async () => {
			const simd = MakeRuntime( "simd" );
			const noSimd = MakeRuntime( "no-simd" );
			unlinkSync( join( noSimd, "Physics.Integration.wasm.gz" ) );
			const plugin = PhysicsWasmPlugin( simd, noSimd );

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /Physics.Integration.wasm.gz/ );
		} );

	it(
		"rejects a runtime with an empty bootstrap file",
		async () => {
			const simd = MakeRuntime( "simd" );
			const noSimd = MakeRuntime( "no-simd" );
			writeFileSync( join( simd, "dotnet.boot.js" ), "" );
			const plugin = PhysicsWasmPlugin( simd, noSimd );

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /dotnet.boot.js/ );
		} );

	it(
		"requires the AOT instance manifest for Release runtimes",
		async () => {
			const simd = MakeRuntime( "simd" );
			const noSimd = MakeRuntime( "no-simd" );
			unlinkSync( join( simd, "aot-instances.wasm.gz" ) );
			const plugin = PhysicsWasmPlugin( simd, noSimd );

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /aot-instances.wasm.gz/ );
		} );

	it(
		"does not require the AOT instance manifest for Debug runtimes",
		async () => {
			const simd = MakeRuntime( "simd" );
			const noSimd = MakeRuntime( "no-simd" );
			unlinkSync( join( simd, "aot-instances.wasm.gz" ) );
			unlinkSync( join( noSimd, "aot-instances.wasm.gz" ) );
			const plugin = PhysicsWasmPlugin(
				simd, noSimd, () => true, "Debug",
			);

			await ( plugin.buildStart as () => Promise<void> )();
		} );

	it(
		"fails fast when the prebuilt SIMD path is not configured",
		async () => {
			const plugin = PhysicsWasmPlugin( "", MakeRuntime( "no-simd" ) );

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /SIMD runtime has no configured path/i );
		} );

	it(
		"fails fast when the prebuilt no-SIMD path is not configured",
		async () => {
			const plugin = PhysicsWasmPlugin( MakeRuntime( "simd" ) );

			await expect(
				( plugin.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /no-SIMD runtime has no configured path/i );
		} );

	it( "skips runtime validation when Physics is disabled", async () => {
		const plugin = PhysicsWasmPlugin( "", undefined, () => false );

		await ( plugin.buildStart as () => Promise<void> )();

		expect( spawnSync ).not.toHaveBeenCalled();
	} );

	it(
		"does not invoke dotnet when the prebuilt runtimes are ready",
		async () => {
			const plugin = PhysicsWasmPlugin(
				MakeRuntime( "simd" ),
				MakeRuntime( "no-simd" ),
			);

			await ( plugin.buildStart as () => Promise<void> )();

			expect( spawnSync ).not.toHaveBeenCalled();
		},
	);

	it.each( [ "development", "test", "production" ] )(
		"uses prebuilt Physics runtimes and never publishes them during "
			+ "%s startup",
		async ( mode ) => {
			const { default: factory } = await import( "../vite.config" );
			const config = ( factory as ( env: unknown ) => UserConfig )(
				{ mode, command: "build" },
			);
			const physics = ( config.plugins as Plugin[] ).find(
				( plugin ) => plugin.name === "physics-wasm",
			)!;

			await ( physics.buildStart as () => Promise<void> )();

			expect( spawnSync ).not.toHaveBeenCalled();
		},
	);

	it.each( [ "SIMD", "no-SIMD" ] )(
		"requires optimized AOT Physics in Dev Preview (%s)",
		async ( variant ) => {
			const simd = MakeRuntime( "preview-simd" );
			const noSimd = MakeRuntime( "preview-no-simd" );
			vi.stubEnv( "PHYSICS_WASM_DIR", simd );
			vi.stubEnv( "PHYSICS_WASM_NOSIMD_DIR", noSimd );
			unlinkSync( join( variant === "SIMD" ? simd : noSimd,
				"aot-instances.wasm.gz" ) );
			const { default: factory } = await import( "../vite.config" );
			const config = ( factory as ( env: unknown ) => UserConfig )(
				{ mode: "development", command: "serve" },
			);
			const physics = ( config.plugins as Plugin[] ).find(
				( plugin ) => plugin.name === "physics-wasm",
			)!;

			expect( config.define?.["__DEV__"] ).toBe( "true" );
			await expect(
				( physics.buildStart as () => Promise<void> )(),
			).rejects.toThrow( /aot-instances.wasm.gz/ );
			expect( spawnSync ).not.toHaveBeenCalled();
		},
	);

	it(
		"keeps the dev server in Dev and serves explicit prebuilt runtimes",
		async () => {
			vi.stubEnv( "PHYSICS_WASM_DIR", MakeRuntime( "override-simd" ) );
			vi.stubEnv(
				"PHYSICS_WASM_NOSIMD_DIR",
				MakeRuntime( "override-no-simd" ),
			);
			const { default: factory } = await import( "../vite.config" );
			const config = ( factory as ( env: unknown ) => UserConfig )(
				{ mode: "production", command: "serve" },
			);
			const physics = ( config.plugins as Plugin[] ).find(
				( plugin ) => plugin.name === "physics-wasm",
			)!;

			expect( config.define?.["__DEV__"] ).toBe( "true" );
			await ( physics.buildStart as () => Promise<void> )();
			expect( spawnSync ).not.toHaveBeenCalled();
		},
	);
} );
