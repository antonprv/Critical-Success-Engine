// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import type { Plugin, UserConfig } from "vite";
import {
	BuildPhysicsWasm, PhysicsWasmPlugin,
	ResolvePhysicsWasmDirectory, ResolvePhysicsWasmNoSimdDirectory,
} from "../BuildTools/PhysicsWasmPlugin";
import type { FBuildRunCommand } from "../BuildTools/ScriptsWasmPlugin";

vi.mock( "node:child_process", async ( importOriginal ) => ( {
	...await importOriginal<typeof import( "node:child_process" )>(),
	spawnSync: vi.fn(),
} ) );

describe( "matching C# build configurations", () => {
	it( "uses Debug paths and preserves explicit runtime overrides", () => {
		expect( ResolvePhysicsWasmDirectory( "/repo/Core", {}, "Debug" ) )
			.toContain( resolve( "/repo/Binaries/Physics/Debug" ) );
		expect( ResolvePhysicsWasmNoSimdDirectory( "/repo/Core", {}, "Debug" ) )
			.toContain( resolve( "/repo/Binaries/PhysicsNoSimd/Debug" ) );
		expect( ResolvePhysicsWasmDirectory( "/repo/Core",
			{ PHYSICS_WASM_DIR: "fixture" }, "Debug" ) )
			.toBe( resolve( "/repo/Core", "fixture" ) );
	} );

	it(
		"publishes matching physics variants and rejects failed builds",
		async () => {
			const run = vi.fn<FBuildRunCommand>( () => ( {
				status: 0, stdout: "", stderr: "",
			} ) );

			BuildPhysicsWasm(
				"/repo/Core",
				"Debug",
				false,
				run,
			);
			expect( run.mock.lastCall![1] ).toContain( "Debug" );
			BuildPhysicsWasm(
				"/repo/Core",
				"Release",
				true,
				run,
			);
			expect( run.mock.lastCall![1] ).toContain( "-p:CseNoSimd=true" );
			run.mockReturnValueOnce(
				{ status: 1, stdout: "bad build", stderr: "details" },
			);
			expect( () => BuildPhysicsWasm( "/repo/Core", "Debug", false,
				run ) ).toThrow( "bad build" );
			run.mockReturnValueOnce( { status: null, stdout: "", stderr: "",
				error: new Error( "no SDK" ) } );
			expect( () => BuildPhysicsWasm( "/repo/Core", "Debug", false,
				run ) ).toThrow( "no SDK" );
			const prepare = vi.fn();
			const plugin = PhysicsWasmPlugin(
				"main",
				"scalar",
				() => true,
				prepare,
			);

			await ( plugin.buildStart as () => Promise<void> )();
			expect( prepare ).toHaveBeenCalledOnce();
			await ( PhysicsWasmPlugin( "main", undefined, () => false,
				prepare ).buildStart as () => Promise<void> )();
			await ( PhysicsWasmPlugin( "main" ).buildStart as () => Promise<
				void
			> )();
			expect( prepare ).toHaveBeenCalledOnce();
		},
	);

	it.each( [ "development", "test", "production" ] )(
		"selects the same managed mode for the whole %s build",
		async ( mode ) => {
			vi.mocked( spawnSync ).mockReturnValue( {
				status: 0, stdout: "", stderr: "",
			} as ReturnType<typeof spawnSync> );
			const { default: factory } = await import( "../vite.config" );
			const config = ( factory as ( env: unknown ) => UserConfig )(
				{ mode, command: "build" },
			);
			const physics = ( config.plugins as Plugin[] ).find(
				( plugin ) => plugin.name === "physics-wasm",
			)!;

			await ( physics.buildStart as () => Promise<void> )();
			const managed = mode === "development" ? "Debug" : "Release";

			expect( vi.mocked( spawnSync ).mock.calls.slice( -2 )
				.every(
					( call ) => ( call[1] as string[] ).includes( managed ),
				) )
				.toBe( true );
		},
	);

	it(
		"keeps the dev server in Dev and skips explicitly supplied runtimes",
		async () => {
			vi.stubEnv( "PHYSICS_WASM_DIR", "fixture" );
			vi.stubEnv( "PHYSICS_WASM_NOSIMD_DIR", "fixture-scalar" );
			const { default: factory } = await import( "../vite.config" );
			const config = ( factory as ( env: unknown ) => UserConfig )(
				{ mode: "production", command: "serve" },
			);
			const physics = ( config.plugins as Plugin[] ).find(
				( plugin ) => plugin.name === "physics-wasm",
			)!;

			await ( physics.buildStart as () => Promise<void> )();
			expect( config.define?.["__DEV__"] ).toBe( "true" );
			expect( spawnSync ).not.toHaveBeenCalled();
		},
	);
} );
