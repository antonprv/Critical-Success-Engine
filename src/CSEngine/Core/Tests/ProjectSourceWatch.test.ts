// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync,
	existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { expect, it, vi } from "vitest";
import { ContractsPlugin } from "../BuildTools/ContractsPlugin";
import {
	ScriptsBundleDirectory, ScriptsWasmPlugin, type FBuildRunDevCommand,
} from "../BuildTools/ScriptsWasmPlugin";

const Wait = { timeout: 5000, interval: 50 };

async function ExternalProject( managed: boolean ) {
	const sandbox = mkdtempSync( join( tmpdir(), "cse-project-watch-" ) );
	const root = join( sandbox, "Engine" );
	const directory = join( sandbox, "My Game" );
	const source = join( directory, "Source", "Scripts" );
	mkdirSync( root, { recursive: true } );
	mkdirSync( source, { recursive: true } );
	const file = join( source, managed ? "Player.cs" : "Score.contract" );
	const contents = managed
		? "class Player {}"
		: [
			"namespace Game;",
			"contract IScore { Add( points: int ); }",
		].join( " " );
	writeFileSync( file, contents );
	const bundle = ScriptsBundleDirectory( directory, "Debug" );
	const run = vi.fn<FBuildRunDevCommand>( async () => {
		mkdirSync( bundle, { recursive: true } );
		writeFileSync( join( bundle, "dotnet.js" ), "compiled" );
		return { status: 0, stdout: "", stderr: "" };
	} );

	if ( managed ) {
		writeFileSync( join( directory, "Game.csproj" ), "<Project />" );
	}

	let server: Awaited<ReturnType<typeof createServer>> | undefined;

	try {
		server = await createServer( {
			configFile: false, root, logLevel: "silent",
			optimizeDeps: { noDiscovery: true, include: [] },
			server: {
				middlewareMode: true, hmr: false,
				watch: {
					ignored: [
						"**/Binaries/**", "**/obj/**", "**/bin/**", "**/Saved/**",
					],
				},
			},
			plugins: [
				managed
					? ScriptsWasmPlugin( {
						Directory: directory, CSharp: "Game.csproj", RunDev: run,
					} )
					: ContractsPlugin( { Directory: directory, CSharp: false } ),
			],
		} );

		const dispose = async (): Promise<void> => {
			await server!.close();
			rmSync( sandbox, { recursive: true, force: true } );
		};

		return { server, file, source, directory, run, dispose };
	}
	catch ( error ) {
		await server?.close();
		rmSync( sandbox, { recursive: true, force: true } );
		throw error;
	}
}

async function WaitForWatchedFile(
	server: Awaited<ReturnType<typeof createServer>>,
	source: string,
	name: string,
): Promise<void> {
	await vi.waitFor( () => {
		expect( server.watcher.getWatched()[source] ?? [] ).toContain( name );
	}, Wait );
}

it( "rebuilds managed scripts when external project sources change", async () => {
	const f = await ExternalProject( true );

	try {
		await vi.waitFor( () => expect( f.run ).toHaveBeenCalledTimes( 1 ), Wait );
		await WaitForWatchedFile( f.server, f.source, "Player.cs" );
		writeFileSync( f.file, "class Player { int Score = 2; }" );
		await vi.waitFor( () => expect( f.run ).toHaveBeenCalledTimes( 2 ), Wait );
		const added = join( f.source, "Added.cs" );
		writeFileSync( added, "class Added {}" );
		await vi.waitFor( () => expect( f.run ).toHaveBeenCalledTimes( 3 ), Wait );
		rmSync( added );
		await vi.waitFor( () => expect( f.run ).toHaveBeenCalledTimes( 4 ), Wait );
		await WaitForWatchedFile( f.server, f.directory, "Game.csproj" );
		writeFileSync(
			join( f.directory, "Game.csproj" ),
			"<Project><PropertyGroup /></Project>",
		);
		await vi.waitFor( () => expect( f.run ).toHaveBeenCalledTimes( 5 ), Wait );
	}
	finally {
		await f.dispose();
	}
} );

it( "regenerates contracts in an external TS-only project without Play", async () => {
	const f = await ExternalProject( false );

	try {
		const output = join( f.source, "Score.contract.ts" );
		await WaitForWatchedFile( f.server, f.source, "Score.contract" );
		await vi.waitFor( () => {
			expect( existsSync( output ) ).toBe( true );
			expect( readFileSync( output, "utf8" ) ).toContain( "Add" );
		}, Wait );
		writeFileSync( f.file, "namespace Game; contract IScore { Reset(); }" );
		await vi.waitFor( () => {
			expect( readFileSync( output, "utf8" ) ).toContain( "Reset" );
		}, Wait );
	}
	finally {
		await f.dispose();
	}
} );
