// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InlineConfig, ResolvedConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	PhysicsHostFile, PhysicsNativeLibrary, PhysicsNativePlugin,
} from "../BuildTools/PhysicsNativePlugin";

let sandbox = "";

afterEach( () => {
	if ( sandbox ) {
		rmSync( sandbox, { recursive: true, force: true } );
		sandbox = "";
	}
} );

/**
 * A project root with a published library at `library`, and the plugin's config
 * over it.
 */
function Setup( library: string | null ) {
	sandbox = mkdtempSync( join( tmpdir(), "physics-native-" ) );
	const root = join( sandbox, "Core" );

	mkdirSync( root, { recursive: true } );
	if ( library ) {
		mkdirSync( join( root, library, ".." ), { recursive: true } );
		writeFileSync( join( root, library ), "native" );
	}
	const info = vi.fn();
	const config = {
		root,
		build: { outDir: "dist" },
		logger: { info },
	} as unknown as ResolvedConfig;

	return { root, info, config };
}

async function Run(
	plugin: ReturnType<typeof PhysicsNativePlugin>,
	config: ResolvedConfig,
): Promise<void> {
	( plugin.configResolved as ( c: ResolvedConfig ) => void )( config );
	await ( plugin.writeBundle as () => Promise<void> )();
}

describe( "the native physics in a desktop build", () => {
	it(
		"keeps Dev on the managed WASM runtime even with a native library",
		async () => {
			const { root, config } = Setup( "lib/PhysicsBridge.dll" );
			const bundle = vi.fn();

			await Run( PhysicsNativePlugin( {
				Desktop: true, Development: true, Enabled: () => true,
				Aliases: [], Bundle: bundle,
				Library: {
					Path: "lib/PhysicsBridge.dll",
					File: "PhysicsBridge.dll",
				},
			} ), config );
			expect( bundle ).not.toHaveBeenCalled();
			expect( existsSync( join( root, "dist", "physics-native" ) ) )
				.toBe( false );
		},
	);

	it( "the library this system publishes; none for others", () => {
		expect( PhysicsNativeLibrary( "win32" )?.File )
			.toBe( "PhysicsBridge.dll" );
		expect( PhysicsNativeLibrary( "linux" )?.Path )
			.toContain( "linux-x64/publish/PhysicsBridge.so" );
		expect( PhysicsNativeLibrary( "darwin" ) ).toBeNull();
		expect( PhysicsNativeLibrary() ).not.toBeUndefined();
	} );

	it(
		"copies the library into physics-native and bundles the host next to "
			+ "it for Node, with the engine's aliases",
		async () => {
			const { root, info, config } = Setup( "lib/PhysicsBridge.dll" );
			const bundle = vi.fn(
				async ( _config: InlineConfig ) => undefined,
			);

			await Run( PhysicsNativePlugin( {
				Desktop: true, Enabled: () => true, Aliases: { "@cse/x": "x" },
				Development: false,
				Library: {
					Path: "lib/PhysicsBridge.dll",
					File: "PhysicsBridge.dll",
				},
				Bundle: bundle,
			} ), config );
			const folder = join( root, "dist", "physics-native" );

			expect(
				readFileSync( join( folder, "PhysicsBridge.dll" ), "utf8" ),
			).toBe( "native" );
			const used = bundle.mock.calls[0]![0];

			expect( used.build?.outDir ).toBe( folder );
			expect( used.build?.ssr ).toMatch( /PhysicsHostMain\.ts$/ );
			expect( used.resolve?.alias ).toEqual( { "@cse/x": "x" } );
			expect( used.define ).toEqual( { __DEV__: "false" } );
			expect(
				( used.build?.rollupOptions?.output as {
					entryFileNames: string;
				} ).entryFileNames,
			)
				.toBe( PhysicsHostFile );
			expect( info.mock.calls.at( -1 )![0] )
				.toContain( "physics-native: PhysicsBridge.dll" );
		},
	);

	it(
		"nothing for a browser build or a project without physics; no "
			+ "library: the WebAssembly physics, and the log says so",
		async () => {
			const bundle = vi.fn();
			const { root, info, config } = Setup( null );
			const options = {
				Aliases: [], Development: false, Bundle: bundle,
				Library: {
					Path: "lib/PhysicsBridge.dll",
					File: "PhysicsBridge.dll",
				},
			};

			await Run(
				PhysicsNativePlugin(
					{ ...options, Desktop: false, Enabled: () => true },
				),
				config,
			);
			await Run(
				PhysicsNativePlugin(
					{ ...options, Desktop: true, Enabled: async () => false },
				),
				config,
			);
			expect( info ).not.toHaveBeenCalled();
			await Run(
				PhysicsNativePlugin(
					{ ...options, Desktop: true, Enabled: () => true },
				),
				config,
			);
			await Run(
				PhysicsNativePlugin(
					{
						...options,
						Desktop: true,
						Enabled: () => true,
						Library: null,
					},
				),
				config,
			);
			expect( info ).toHaveBeenCalledTimes( 2 );
			expect( info.mock.calls[0]![0] )
				.toContain( "runs the WebAssembly physics" );
			expect( bundle ).not.toHaveBeenCalled();
			expect( existsSync( join( root, "dist" ) ) ).toBe( false );
			// the library this system publishes, by default (none in a fresh
			// root)
			await Run(
				PhysicsNativePlugin(
					{
						Aliases: [],
						Development: false,
						Bundle: bundle,
						Desktop: true,
						Enabled: () => true,
					},
				),
				config,
			);
			expect( bundle ).not.toHaveBeenCalled();
		},
	);
} );
