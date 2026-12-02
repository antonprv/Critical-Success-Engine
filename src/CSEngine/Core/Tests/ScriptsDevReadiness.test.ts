// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
	type FScriptsWasmPluginOptions,
} from "../BuildTools/ScriptsWasmPlugin";

type FResult = ReturnType<FBuildRunCommand>;

async function Fixture(
	csproj: string | null = "Game.csproj",
	configure: ( options: FScriptsWasmPluginOptions )
	=> FScriptsWasmPluginOptions = options => options,
) {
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
		configure( {
			Directory: directory, CSharp: csproj, Run: sync, RunDev: run,
		} ),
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
	const closed = vi.fn();
	const http = createServer( ( req, res ) => {
		requested( req.url );
		res.once( "close", () => closed( req.url ) );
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
		closed,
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
			expect( f.run.mock.lastCall![1][6] ).toBe(
				"-p:CseGameBuildRoot=" + resolve(
					f.directory, "Saved/Cache/Managed/Game.csproj",
				),
			);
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

it( "passes unrelated requests through without C#", async () => {
	const f = await Fixture( null );

	try {
		expect( await ( await fetch( f.url + "/other" ) ).text() )
			.toBe( "editor-independent" );
		expect( f.run ).not.toHaveBeenCalled();
	}
	finally {
		await f.dispose();
	}
} );

it( "does not publish after close during module discovery", async () => {
	let releaseModules!: ( modules: readonly string[] ) => void;
	const modules = new Promise<readonly string[]>( resolve => {
		releaseModules = resolve;
	} );
	const f = await Fixture( "Game.csproj", options => ( {
		...options, Modules: () => modules,
	} ) );

	try {
		( f.plugin.closeBundle as () => void )();
		releaseModules( ["Engine"] );
		expect( ( await fetch( f.ready ) ).status ).toBe( 500 );
		expect( f.run ).not.toHaveBeenCalled();
		expect( f.logger.error ).not.toHaveBeenCalled();
	}
	finally {
		releaseModules( [] );
		await f.dispose();
	}
} );

it( "reports rejection and refuses stale artifacts", async () => {
	const f = await Fixture( "Game.csproj", options => ( {
		...options,
		RunDev: async () => {
			throw new Error( "publish rejected" );
		},
	} ) );

	try {
		await vi.waitFor( () => expect( f.logger.error ).toHaveBeenCalledWith(
			expect.stringContaining( "publish rejected" ),
		) );
		expect( ( await fetch( f.ready ) ).status ).toBe( 500 );
		expect( ( await fetch( f.artifact ) ).status ).toBe( 503 );
	}
	finally {
		await f.dispose();
	}
} );

it( "suppresses publisher rejection after cancellation", async () => {
	const f = await Fixture( "Game.csproj", options => ( {
		...options,
		RunDev: ( _command, _args, opts ) => (
			new Promise( ( _resolve, reject ) => {
				opts.signal.addEventListener( "abort", () => {
					reject( new Error( "cancelled" ) );
				}, { once: true } );
			} )
		),
	} ) );

	try {
		const pending = fetch( f.artifact );
		await vi.waitFor( () => expect( f.requested ).toHaveBeenCalledWith(
			ScriptsWasmUrlPrefix + "dotnet.js",
		) );
		( f.plugin.closeBundle as () => void )();
		expect( ( await pending ).status ).toBe( 503 );
		expect( ( await fetch( f.ready ) ).status ).toBe( 500 );
		expect( f.logger.error ).not.toHaveBeenCalled();
	}
	finally {
		await f.dispose();
	}
} );

it( "discards disconnected responses without cancelling publish", async () => {
	const f = await Fixture();
	const controller = new AbortController();

	try {
		const pending = fetch( f.artifact, { signal: controller.signal } )
			.catch( error => error as Error );
		await vi.waitFor( () => expect( f.requested ).toHaveBeenCalledWith(
			ScriptsWasmUrlPrefix + "dotnet.js",
		) );
		controller.abort();
		expect( ( await pending as Error ).name ).toBe( "AbortError" );
		await vi.waitFor( () => expect( f.closed ).toHaveBeenCalledWith(
			ScriptsWasmUrlPrefix + "dotnet.js",
		) );
		writeFileSync( f.file, "fresh" );
		f.complete( 0 );
		await vi.waitFor( async () => {
			expect( ( await fetch( f.ready ) ).status ).toBe( 200 );
		} );
		expect( await ( await fetch( f.artifact ) ).text() ).toBe( "fresh" );
		expect( f.logger.error ).not.toHaveBeenCalled();
	}
	finally {
		controller.abort();
		await f.dispose();
	}
} );

it( "default publisher refuses missing projects", async () => {
	const f = await Fixture( "Game.csproj", ( {Directory, CSharp} ) => (
		{ Directory, CSharp }
	) );

	try {
		await vi.waitFor( () => expect( f.logger.error ).toHaveBeenCalledWith(
			expect.stringContaining( "Game.csproj did not build" ),
		), { timeout: 15000, interval: 50 } );
		expect( ( await fetch( f.ready ) ).status ).toBe( 500 );
		expect( ( await fetch( f.artifact ) ).status ).toBe( 503 );
	}
	finally {
		await f.dispose();
	}
} );

it( "publishes versioned compile status with bounded errors and recovery", async () => {
	const f = await Fixture();
	const status = f.url + "/__cse/scripts-status";
	const read = async () => {
		const response = await fetch( status );
		expect( response.status ).toBe( 200 );
		expect( response.headers.get( "Cache-Control" ) ).toBe( "no-store" );
		expect( response.headers.get( "Content-Type" ) ).toContain(
			"application/json",
		);
		return response.json();
	};

	try {
		expect( await read() ).toEqual( {
			state: "building", revision: 1, completed: 0, successful: 0,
			error: null,
		} );
		const wrong = await fetch( status, { method: "POST" } );
		expect( wrong.status ).toBe( 405 );
		expect( wrong.headers.get( "Allow" ) ).toBe( "GET" );
		f.complete( 0 );
		await vi.waitFor( async () => expect( await read() ).toEqual( {
			state: "ready", revision: 1, completed: 1, successful: 1,
			error: null,
		} ) );
		f.watchers.get( "change" )!( join( f.directory, "Source/Game.cs" ) );
		await vi.waitFor( () => expect( f.builds ).toHaveLength( 2 ) );
		expect( await read() ).toEqual( {
			state: "building", revision: 2, completed: 1, successful: 1,
			error: null,
		} );
		f.complete( 1, 1 );
		await vi.waitFor( async () => expect( await read() ).toEqual( {
			state: "failed", revision: 2, completed: 2, successful: 1,
			error: "error CS1002",
		} ) );
		f.watchers.get( "change" )!( join( f.directory, "Source/Game.cs" ) );
		await vi.waitFor( () => expect( f.builds ).toHaveLength( 3 ) );
		f.complete( 2 );
		await vi.waitFor( async () => expect( await read() ).toEqual( {
			state: "ready", revision: 3, completed: 3, successful: 3,
			error: null,
		} ) );
		( f.plugin.closeBundle as () => void )();
		expect( await read() ).toEqual( {
			state: "cancelled", revision: 3, completed: 3, successful: 3,
			error: null,
		} );
	}
	finally {
		await f.dispose();
	}
} );

it( "does not report compilation for a project without C# scripts", async () => {
	const f = await Fixture( null );

	try {
		const response = await fetch( f.url + "/__cse/scripts-status" );
		expect( response.status ).toBe( 200 );
		expect( await response.json() ).toEqual( {
			state: "absent", revision: 0, completed: 0, successful: 0,
			error: null,
		} );
		expect( f.run ).not.toHaveBeenCalled();
		expect( ( await fetch( f.url + "/__cse/scripts-status", {
			method: "POST",
		} ) ).status ).toBe( 405 );
	}
	finally {
		await f.dispose();
	}
} );

it( "bounds diagnostic payloads and isolates revisions per project", async () => {
	const detail = "error " + "x".repeat( 8000 );
	const failed = await Fixture( "Game.csproj", options => ( {
		...options,
		RunDev: async () => ( { status: 1, stdout: detail, stderr: "" } ),
	} ) );
	const other = await Fixture();

	try {
		await vi.waitFor( async () => {
			const result = await ( await fetch(
				failed.url + "/__cse/scripts-status",
			) ).json();

			expect( result ).toEqual( {
				state: "failed", revision: 1, completed: 1, successful: 0,
				error: detail.slice( 0, 4096 ),
			} );
		} );
		expect( await ( await fetch(
			other.url + "/__cse/scripts-status",
		) ).json() ).toEqual( {
			state: "building", revision: 1, completed: 0, successful: 0,
			error: null,
		} );
		expect( failed.logger.error ).toHaveBeenCalledWith(
			expect.stringContaining( detail ),
		);
	}
	finally {
		await failed.dispose();
		await other.dispose();
	}
} );

it( "publishes contract diagnostics without launching another publisher", async () => {
	const f = await Fixture();
	const contract = join( f.directory, "Source/Score.contract" );

	try {
		f.complete( 0 );
		await vi.waitFor( async () => expect(
			( await fetch( f.ready ) ).status,
		).toBe( 200 ) );
		mkdirSync( join( f.directory, "Source" ), { recursive: true } );
		writeFileSync( contract, "contract {" );
		f.watchers.get( "change" )!( contract );
		await vi.waitFor( async () => {
			expect( await ( await fetch(
				f.url + "/__cse/scripts-status",
			) ).json() ).toEqual( {
				state: "failed", revision: 2, completed: 2, successful: 1,
				error: expect.stringContaining( "Expected a contract name" ),
			} );
		} );
		expect( f.run ).toHaveBeenCalledOnce();
		expect( f.logger.error ).toHaveBeenCalledWith(
			expect.stringContaining( "the .contract files have problems" ),
		);
		expect( ( await fetch( f.artifact ) ).status ).toBe( 503 );
		( f.plugin.closeBundle as () => void )();
		expect( await ( await fetch(
			f.url + "/__cse/scripts-status",
		) ).json() ).toMatchObject( { state: "cancelled", error: null } );
	}
	finally {
		await f.dispose();
	}
} );
