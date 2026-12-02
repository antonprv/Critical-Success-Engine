/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResolvedConfig, ViteDevServer } from "vite";
import { describe, expect, it, vi } from "vitest";
import { ScriptsWasmPlugin, type FBuildRunCommand } from "../BuildTools/ScriptsWasmPlugin";

describe( "a project's C# scripts and the engine's modules", () => {
	it( "build them for the build's engine modules, read before building", async () => {
		const directory = mkdtempSync( join( tmpdir(), "cse-scripts-modules-" ) );
		const run = vi.fn<FBuildRunCommand>( () => ( { status: 0, stdout: "", stderr: "" } ) );
		const plugin = ScriptsWasmPlugin( {
			Directory: directory,
			CSharp: "Game.csproj",
			Run: run,
			Modules: async () => [ "Engine", "CSharpScripting" ],
		} );
		const logger = { info: vi.fn(), error: vi.fn() };

		( plugin.configResolved as ( c: ResolvedConfig ) => void )( {
			command: "serve", logger, root: directory, build: { outDir: "dist" },
		} as unknown as ResolvedConfig );
		await ( plugin.configureServer as ( s: ViteDevServer ) => Promise<void> )( {
			middlewares: { use: vi.fn() },
			watcher: { add: vi.fn(), on: vi.fn() },
			ws: { send: vi.fn() },
		} as unknown as ViteDevServer );
		await vi.waitFor( () => expect( run.mock.lastCall![1].at( -1 ) ).toBe( "-p:CSEngineModules=Engine%3BCSharpScripting" ) );
		await ( plugin.buildStart as () => Promise<void> )();
		// without a list of modules: nothing to read
		await ( ScriptsWasmPlugin( { Directory: directory, CSharp: null } ).buildStart as () => Promise<void> )();
	} );
} );
