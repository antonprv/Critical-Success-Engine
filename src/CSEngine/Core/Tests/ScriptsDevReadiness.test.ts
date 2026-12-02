// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { ResolvedConfig, ViteDevServer } from "vite";
import { expect, it, vi } from "vitest";
import {
	ScriptsBundleDirectory, ScriptsWasmPlugin, ScriptsWasmUrlPrefix,
	type FBuildRunDevCommand, type FBuildRunCommand,
} from "../BuildTools/ScriptsWasmPlugin";

type FResult = ReturnType<FBuildRunCommand>;

async function Fixture( csproj: string | null = "Game.csproj" ) {
	const directory = mkdtempSync( join( tmpdir(), "cse-managed-ready-" ) );
	const bundle = ScriptsBundleDirectory( directory, "Debug" );
	mkdirSync( bundle, { recursive: true } );
	const file = join( bundle, "dotnet.js" );
	writeFileSync( file, "stale" );
	const builds: {
		Resolve: ( result: FResult ) => void;
		Signal: AbortSignal;
	}[] = [];
	const run = vi.fn<FBuildRunDevCommand>( ( _command, _args, options ) => (
		new Promise<FResult>( resolve => {
			builds.push( { Resolve: resolve, Signal: options.signal } );
			options.signal.addEventListener( "abort", () => {
				resolve( { status: 1, stdout: "", stderr: "cancelled" } );
			}, { once: true } );
		} )
	) );
	const sync = vi.fn<FBuildRunCommand>(
		() => ( { status: 1, stdout: "", stderr: "" } ),
	);
	const plugin = ScriptsWasmPlugin(
		{ Directory: directory, CSharp: csproj, Run: sync, RunDev: run },
	);
	const logger = { info: vi.fn(), error: vi.fn() };
	( plugin.configResolved as ( c: ResolvedConfig ) => void )( {
		command: "serve", logger, root: directory, build: { outDir: "dist" },
	} as unknown as ResolvedConfig );
	let handler: (
		req: IncomingMessage,
		res: ServerResponse,
		next: () => void,
	) => void = ( _req, _res, next ) => next();
	const requested = vi.fn();
	const http = createServer( ( req, res ) => {
		requested( req.url );
		handler( req, res, () => {
			res.end( "editor-independent" );
		} );
	} );
	const watchers = new Map<string, ( file: string ) => void>();
	const send = vi.fn();
	await ( plugin.configureServer as ( s: ViteDevServer ) => Promise<void> )( {
		middlewares: { use: ( fn: typeof handler ) => {
			handler = fn;
		} },
		watcher: {
			add: vi.fn(),
			on: (
				event: string,
				callback: ( file: string ) => void,
			) => {
				watchers.set( event, callback );
			},
		},
		ws: { send },
		httpServer: http,
	} as unknown as ViteDevServer );
	await new Promise<void>(
		resolve => http.listen( 0, "127.0.0.1", resolve ),
	);
	const url = "http://127.0.0.1:" + ( http.address() as AddressInfo ).port;
	const ready = url + "/__cse/scripts-ready";
	const artifact = url + ScriptsWasmUrlPrefix + "dotnet.js";
	const complete = ( index: number, status = 0 ): void => {
		builds[index]!.Resolve(
			{ status, stdout: status ? "error CS1002" : "", stderr: "" },
		);
	};
	const dispose = async (): Promise<void> => {
		( plugin.closeBundle as () => void )();
		http.closeAllConnections();
		await new Promise<void>( resolve => http.close( () => resolve() ) );
		rmSync( directory, { recursive: true, force: true } );
	};

	return {
		directory,
		file,
		builds,
		run,
		sync,
		url,
		ready,
		artifact,
		complete,
		dispose,
		requested,
		watchers,
		send,
		logger,
		plugin,
	};
}

it(
	"serves HTTP while managed publish is pending, then serves only the "
		+ "completed bundle",
	async () => {
		const f = await Fixture();

		try {
			expect( f.run ).toHaveBeenCalledOnce();
			expect( f.sync ).not.toHaveBeenCalled();
			expect( await ( await fetch( f.url ) ).text() )
				.toBe( "editor-independent" );
			expect( ( await fetch( f.ready ) ).status ).toBe( 202 );
			let served = false;
			const pending = fetch( f.artifact ).then( async response => {
				served = true;
				return response.text();
			} );
			await vi.waitFor( () => expect( f.requested ).toHaveBeenCalledWith(
				ScriptsWasmUrlPrefix + "dotnet.js",
			) );
			expect( served ).toBe( false );
			writeFileSync( f.file, "fresh" );
			f.complete( 0 );
			expect( await pending ).toBe( "fresh" );
			expect( ( await fetch( f.ready ) ).status ).toBe( 200 );
		}
		finally {
			await f.dispose();
		}
	},
);

it(
	"serializes changes during publish, denies stale assets on failure, and "
		+ "recovers on an edit",
	async () => {
		const f = await Fixture();

		try {
			f.watchers.get( "change" )!(
				join( f.directory, "Source/Game.cs" ),
			);
			f.watchers.get( "add" )!(
				join( f.directory, "Source/Another.cs" ),
			);
			f.watchers.get( "unlink" )!(
				join( f.directory, "Source/Removed.cs" ),
			);
			expect( f.run ).toHaveBeenCalledTimes( 1 );
			f.complete( 0 );
			await vi.waitFor(
				() => expect( f.run ).toHaveBeenCalledTimes( 2 ),
			);
			expect( ( await fetch( f.ready ) ).status ).toBe( 202 );
			expect( f.send ).not.toHaveBeenCalled();
			const pending = fetch( f.artifact );
			f.complete( 1, 1 );
			expect( ( await pending ).status ).toBe( 503 );
			expect( ( await fetch( f.ready ) ).status ).toBe( 500 );
			expect( f.send ).not.toHaveBeenCalled();
			expect( f.logger.error )
				.toHaveBeenCalledWith(
					expect.stringContaining( "error CS1002" ),
				);
			f.watchers.get( "change" )!(
				join( f.directory, "Source/Score.contract.cs" ),
			);
			f.watchers.get( "change" )!(
				join( f.directory, "obj/Generated.cs" ),
			);
			f.watchers.get( "change" )!(
				join( f.directory, "../Other/Game.cs" ),
			);
			expect( f.run ).toHaveBeenCalledTimes( 2 );
			f.watchers.get( "change" )!(
				join( f.directory, "Source/Score.contract" ),
			);
			await vi.waitFor(
				() => expect( f.run ).toHaveBeenCalledTimes( 3 ),
			);
			writeFileSync( f.file, "recovered" );
			f.complete( 2 );
			await vi.waitFor( () => expect( f.send ).toHaveBeenCalledOnce() );
			expect( ( await fetch( f.ready ) ).status ).toBe( 200 );
			expect( await ( await fetch( f.artifact ) ).text() )
				.toBe( "recovered" );
		}
		finally {
			await f.dispose();
		}
	},
);

it(
	"cancels a pending managed build and rejects its assets on close",
	async () => {
		const f = await Fixture();

		try {
			const pending = fetch( f.artifact );
			await vi.waitFor( () => expect( f.requested ).toHaveBeenCalledWith(
				ScriptsWasmUrlPrefix + "dotnet.js",
			) );
			( f.plugin.closeBundle as () => void )();
			expect( f.builds[0]!.Signal.aborted ).toBe( true );
			expect( ( await pending ).status ).toBe( 503 );
			f.watchers.get( "change" )!(
				join( f.directory, "Source/Game.cs" ),
			);
			expect( f.run ).toHaveBeenCalledTimes( 1 );
			expect( f.send ).not.toHaveBeenCalled();
		}
		finally {
			await f.dispose();
		}
	},
);

it(
	"reports ready without compiling when the project has no managed scripts",
	async () => {
		const f = await Fixture( null );

		try {
			expect( f.run ).not.toHaveBeenCalled();
			expect( f.sync ).not.toHaveBeenCalled();
			const response = await fetch( f.ready );
			expect( response.status ).toBe( 200 );
			expect( await response.text() ).toBe( "ready" );
		}
		finally {
			await f.dispose();
		}
	},
);
