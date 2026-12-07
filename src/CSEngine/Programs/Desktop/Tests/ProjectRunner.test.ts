// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, Server } from "node:http";
import { createServer as createSocketServer, type Server as SocketServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDevServers } from "../Source/Main/ProjectDevServers";
import { CSProjectLogSessions, ProjectLogSessionsRoute } from "../../../Core/BuildTools/ProjectLogSessions.ts";
import { BuildDirectory, DesktopPlatformOf, IsProgram, Pnpm, ProjectRunner, ServeDirectory, SiteDirectory, WriteElectronShell } from "../Source/Main/ProjectRunner";

let sandbox = "";
const servers: { close(): void; }[] = [];

beforeEach( () => {
	sandbox = mkdtempSync( join( tmpdir(), "cse-runner-" ) );
} );

afterEach( () => {
	for ( const server of servers.splice( 0 ) ) {
		server.close();
	}
	rmSync( sandbox, { recursive: true, force: true } );
} );

/** A project file, with the builds named by `builds` ("Web/Dev"...); a Desktop build gets its Electron shell too. */
function Project( ...builds: string[] ): string {
	const file = join( sandbox, "Moon", "Moon.cseproject" );
	mkdirSync( join( sandbox, "Moon" ), { recursive: true } );
	writeFileSync( file, "{}" );
	for ( const build of builds ) {
		// a desktop build: its executable, its site in Data/
		const directory = join( sandbox, "Moon", "Binaries", build );
		const web = build.startsWith( "Web" );
		mkdirSync( join( directory, web ? "" : "Data" ), { recursive: true } );
		writeFileSync( join( directory, web ? "" : "Data", "index.html" ), "<p>moon</p>" );
		if ( !web ) {
			writeFileSync( join( directory, build.startsWith( "Windows" ) ? "Moon.exe" : "Moon.AppImage" ), "" );
		}
	}
	return file;
}

/** What a spawned process looks like to the runner. */
class FakeChild extends EventEmitter {
	public exitCode: number | null = null;

	public readonly stdout: EventEmitter | null = new EventEmitter();

	public readonly stderr: EventEmitter | null = new EventEmitter();

	public readonly kill = vi.fn( () => {
		this.Exit( null );
		return true;
	} );

	public readonly unref = vi.fn();

	public Exit( code: number | null ): void {
		this.exitCode = code ?? 0;
		this.emit( "exit", code );
	}
}

type SpawnCall = { command: string; args: string[]; options: { cwd?: string; env?: Record<string, string | undefined>; shell?: boolean; detached?: boolean; }; };

/** A spawner that records its calls and lets `behave` play the process. */
function Spawner( behave: ( call: SpawnCall, child: FakeChild ) => void = () => undefined ) {
	const calls: SpawnCall[] = [];
	const children: FakeChild[] = [];
	const fake = ( command: string, args: string[], options: SpawnCall["options"] ) => {
		const child = new FakeChild();
		const call = { command, args, options };
		calls.push( call );
		children.push( child );
		behave( call, child );
		return child;
	};
	return { Spawn: fake as unknown as typeof spawn, calls, children };
}

/** GET a URL; resolves with the status, the content type and the body. */
function Fetch( url: string, path: string ): Promise<{ status: number; type: string | undefined; body: string; isolation?: unknown; }> {
	return new Promise( ( done, fail ) => {
		const target = new URL( url );
		const call = request( { host: target.hostname, port: target.port, path, method: "GET" }, ( response ) => {
			let body = "";
			response.on( "data", ( chunk: Buffer ) => {
				body += chunk.toString();
			} );
			response.on( "end", () => done( {
				status: response.statusCode!, type: response.headers["content-type"], body,
				...( response.headers["cross-origin-opener-policy"] && {
					isolation: [ response.headers["cross-origin-opener-policy"], response.headers["cross-origin-embedder-policy"] ],
				} ),
			} ) );
		} );
		call.on( "error", fail );
		call.end();
	} );
}

/** The dev server a fake `pnpm exec vite --port N` starts: a real one on that port. */
function AnnounceDevServer( server: Server | SocketServer, args: string[], child: FakeChild ): void {
	server.once( "listening", () => {
		const port = args[args.indexOf( "--port" ) + 1];
		child.stdout?.emit( "data", Buffer.from( "\x1b[32m➜\x1b[39m Local: http://127.0.0.1:" ) );
		child.stdout?.emit( "data", Buffer.from( `${ port }/\n` ) );
	} );
}

function ServeOnPort( args: string[], child: FakeChild ): Server {
	const server = createServer( ( _request, response ) => response.end( "dev" ) );
	AnnounceDevServer( server, args, child );
	server.listen( Number( args[args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
	servers.push( server );
	return server;
}

describe( "hosting a built site", () => {
	it( "builds go to Binaries/<platform>/<configuration> next to the project; a desktop one's site to Data/ there", () => {
		expect( BuildDirectory( "/games/Moon/Moon.cseproject", "Windows", "Prod" ) ).toBe( join( "/games/Moon", "Binaries", "Windows", "Prod" ) );
		expect( SiteDirectory( "/games/Moon/Moon.cseproject", "Linux", "Test" ) ).toBe( join( "/games/Moon", "Binaries", "Linux", "Test", "Data" ) );
		expect( SiteDirectory( "/games/Moon/Moon.cseproject", "Web", "Test" ) ).toBe( join( "/games/Moon", "Binaries", "Web", "Test" ) );
		expect( [ DesktopPlatformOf( "win32" ), DesktopPlatformOf( "linux" ), DesktopPlatformOf( "darwin" ) ] ).toEqual( [ "Windows", "Linux", null ] );
	} );

	it( "serves the folder: index.html for a folder, content types by extension, 404 for what is missing, 403 outside it", async () => {
		const root = join( sandbox, "site" );
		mkdirSync( root );
		writeFileSync( join( root, "index.html" ), "<h1>hi</h1>" );
		writeFileSync( join( root, "game.wasm" ), "wasm" );
		writeFileSync( join( root, "blob.xyz" ), "?" );
		writeFileSync( join( sandbox, "secret.txt" ), "no" );
		const { Url, Server } = await ServeDirectory( root );
		servers.push( Server );
		expect( Url ).toMatch( /^http:\/\/127\.0\.0\.1:\d+\/$/ );
		// cross-origin isolated: the game's workers may share memory
		expect( await Fetch( Url, "/?from=menu" ) ).toEqual( {
			status: 200, type: "text/html; charset=utf-8", body: "<h1>hi</h1>", isolation: [ "same-origin", "credentialless" ],
		} );
		expect( ( await Fetch( Url, "/game.wasm" ) ).type ).toBe( "application/wasm" );
		expect( ( await Fetch( Url, "/blob.xyz" ) ).type ).toBe( "application/octet-stream" );
		expect( ( await Fetch( Url, "/nothing.js" ) ).status ).toBe( 404 );
		expect( ( await Fetch( Url, "/%2e%2e/secret.txt" ) ).status ).toBe( 403 );
	} );

	it( "a Desktop build gets an Electron shell: its main script and the package.json naming it", () => {
		const directory = join( sandbox, "out" );
		WriteElectronShell( directory, "MoonRise" );
		expect( JSON.parse( readFileSync( join( directory, "package.json" ), "utf8" ) ) ).toEqual( { name: "moonrise", version: "1.0.0", main: "electron-main.cjs" } );
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "new BrowserWindow" );
		// the game's files in Data/ beside the executable; logs only when asked
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "join(home, \"Data\")" );
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "settings.cseLogs ? join(home, \"Logs\")" );
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "...Isolation" );
		// the native physics: a utility process, the page's messages through the preload
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "utilityProcess.fork(physicsHost" );
		expect( readFileSync( join( directory, "electron-preload.cjs" ), "utf8" ) ).toContain( "ipcRenderer.postMessage(\"cse-physics\"" );
		// the developer console's profiler: asked through the preload, run in main (a dev build has its modules)
		expect( readFileSync( join( directory, "electron-preload.cjs" ), "utf8" ) ).toContain( "ipcRenderer.invoke(\"cse-profiler\", \"stop\", sync)" );
		expect( readFileSync( join( directory, "electron-main.cjs" ), "utf8" ) ).toContain( "new HostProfile(main.webContents" );
		expect( existsSync( join( directory, "profiler" ) ) ).toBe( false );
	} );

	it( "acknowledges a shell exit request only after the game finishes", async () => {
		const directory = join( sandbox, "exit-shell" );
		WriteElectronShell( directory, "MoonRise" );
		const bridge = new Map<string, { OnExitRequested: ( shutdown: () => Promise<void> ) => void; }>();
		const ipc = new EventEmitter();
		const send = vi.fn();
		runInNewContext( readFileSync( join( directory, "electron-preload.cjs" ), "utf8" ), {
			require: () => ({
				contextBridge: { exposeInMainWorld: bridge.set.bind( bridge ) },
				ipcRenderer: Object.assign( ipc, { send, sendSync: () => false } ),
			}),
			window: { addEventListener: vi.fn() },
		} );
		let finish!: () => void;
		bridge.get( "cseDesktop" )!.OnExitRequested(
			() => new Promise<void>( resolve => { finish = resolve; } ),
		);
		const [onExitRequest] = ipc.listeners( "cse:exit-request" );
		expect( onExitRequest ).toBeDefined();
		const acknowledge = onExitRequest!( {}, 42 );
		expect( send.mock.calls ).toEqual( [["cse:exit-ready"]] );
		finish();
		await acknowledge;
		expect( send ).toHaveBeenLastCalledWith( "cse:exit-result", 42, null );
	} );

	it( "a Dev desktop build's shell logs, and its site carries the profiler's modules; where its traces go", () => {
		const directory = join( sandbox, "dev-shell" );
		const site = join( sandbox, "dev-site" );
		const core = join( __dirname, "..", "..", "..", "Core" );
		mkdirSync(join(site, "assets"), { recursive: true });
		for (const file of ["EngineIcon.svg", "EngineIcon.png", "EngineIcon.ico"]) writeFileSync(join(site, "assets", file), file);
		WriteElectronShell( directory, "MoonRise", { Site: site, Logs: true, Profiler: { CoreDirectory: core, Profiling: "C:/Moon/Saved/Profiling" } } );
		expect(readFileSync(join(directory, "assets/EngineIcon.ico"), "utf8")).toBe("EngineIcon.ico");
		expect( readFileSync( join( site, "profiler", "HostProfile.mjs" ), "utf8" ) ).toContain( "export class HostProfile" );
		expect( existsSync( join( site, "profiler", "Trace.mjs" ) ) ).toBe( true );
		expect( JSON.parse( readFileSync( join( directory, "package.json" ), "utf8" ) ) ).toMatchObject( { cseLogs: true, cseProfiling: "C:/Moon/Saved/Profiling" } );
		// an engine without its Perf folder: no host half
		const bare = join( sandbox, "bare-shell" );
		WriteElectronShell( bare, "MoonRise", { Profiler: { CoreDirectory: "/core", Profiling: "x" } } );
		expect( existsSync( join( bare, "profiler" ) ) ).toBe( false );
	} );
} );

describe( "ProjectRunner: what can run", () => {
	it( "dev needs the project; a build mode needs its build (a desktop one its executable and Data/, on its own system)", () => {
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Platform: "win32" } );
		const none = { "dev": false, "web:dev": false, "web:test": false, "web:prod": false, "windows:dev": false, "windows:test": false, "windows:prod": false, "linux:dev": false, "linux:test": false, "linux:prod": false };
		expect( runner.Availability( join( sandbox, "Nope.cseproject" ) ) ).toEqual( none );
		const file = Project( "Web/Prod", "Windows/Dev", "Linux/Dev" );
		// an executable without its Data/: not a build
		mkdirSync( join( sandbox, "Moon", "Binaries", "Windows", "Prod" ), { recursive: true } );
		writeFileSync( join( sandbox, "Moon", "Binaries", "Windows", "Prod", "Moon.exe" ), "" );
		expect( runner.Availability( file ) ).toEqual( { ...none, "dev": true, "web:prod": true, "windows:dev": true } );
		// on Linux the Linux build runs
		expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Platform: "linux" } ).Availability( file ) ).toEqual( { ...none, "dev": true, "web:prod": true, "linux:dev": true } );
	} );
} );

describe( "ProjectRunner: running", () => {
	it(
		"reads module readiness only while the editor owns the project server",
		async () => {
			const { Spawn, children } = Spawner( ( call, child ) => {
				let state: "failed" | "preparing" = "failed";
				const server = createServer( ( request, response ) => {
					if ( request.url === "/__cse/modules-ready/retry" ) {
						expect( request.method ).toBe( "POST" );
						response.statusCode = state === "failed" ? 202 : 409;
						state = "preparing";
						response.setHeader( "Content-Type", "application/json" );
						response.end( JSON.stringify( { state } ) );
					}
					else if ( request.url === "/__cse/modules-ready" ) {
						response.statusCode = state === "failed" ? 500 : 202;
						response.setHeader( "Content-Type", "application/json" );
						response.setHeader( "Cache-Control", "no-store" );
						response.end( JSON.stringify( state === "failed"
							? { state, error: "broken import" } : { state } ) );
					}
					else response.end( "dev" );
				} );
				AnnounceDevServer( server, call.args, child );
				server.listen(
					Number( call.args[call.args.indexOf( "--port" ) + 1] ),
					"127.0.0.1",
				);
				servers.push( server );
			} );
			const open = vi.fn();
			const runner = new ProjectRunner( {
				CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5,
			} );
			const file = Project();
			writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
			try {
				const url = await runner.PrepareGamePreview( file );
				expect( await runner.ReadGameModuleReadiness( file ) ).toEqual( {
					server: 1, status: { state: "failed", error: "broken import" },
				} );
				expect( await runner.RetryGameModulePreparation( file ) ).toEqual( {
					server: 1, status: { state: "preparing" },
				} );
				expect( await runner.RetryGameModulePreparation( file ) ).toBeNull();
				expect( await runner.ReadGameModuleReadiness( file ) ).toEqual( {
					server: 1, status: { state: "preparing" },
				} );
				await runner.Run( file, "dev" );
				expect( open ).toHaveBeenCalledWith( url );
				runner.ReleaseGamePreview( file );
				expect( await runner.ReadGameModuleReadiness( file ) ).toBeNull();
				expect( children[0]!.kill ).not.toHaveBeenCalled();
			}
			finally { runner.Dispose(); }
		},
	);

	it( "releases an editor-only game server and starts a fresh server on reopen", async () => {
		const { Spawn, calls, children } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5 } );
		const file = Project();
		writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
		try {
			await runner.PrepareGamePreview( file );
			runner.ReleaseGamePreview( file );
			expect( children[0]!.kill ).toHaveBeenCalledOnce();
			await runner.PrepareGamePreview( file );
			expect( calls ).toHaveLength( 2 );
		} finally { runner.Dispose(); }
	} );

	it( "prewarms a gated game server without issuing a log session", async () => {
		const { Spawn, calls } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const runner = new ProjectRunner( {
			CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5,
			RuntimeLogSessions: true,
		} );
		const file = Project();
		writeFileSync( file, '{"Name":"Moon"}' );
		try {
			const url = await runner.PrepareGamePreview( file );

			expect( new URL( url ).hash ).toBe( "" );
			expect( calls[0]?.options.env?.["CSE_DESKTOP_LOG_KEY"] )
				.toMatch( /^[a-f0-9]{64}$/u );
		}
		finally { runner.Dispose(); }
	} );

	it( "a desktop build gets a physics log session that is not the page ticket", async () => {
		let sessions!: CSProjectLogSessions;
		const { Spawn, calls } = Spawner( ( call, child ) => {
			if ( !call.args.includes( "exec" ) ) return;
			sessions = new CSProjectLogSessions( call.options.env!["CSE_DESKTOP_LOG_KEY"]! );
			const server = createServer( ( request, response ) => {
				if ( request.url === ProjectLogSessionsRoute ) sessions.Handle( request, response );
				else response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const open = vi.fn<( url: string ) => void>();
		const runner = new ProjectRunner( {
			CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5,
			RuntimeLogSessions: true, Platform: "win32",
		} );
		const file = Project( "Windows/Prod" );
		const tokenOf = ( url: string ) => new URLSearchParams( new URL( url ).hash.slice( 1 ) ).get( "cse-log-session" );
		writeFileSync( file, "{\"Name\":\"Moon\"}" );
		try {
			await runner.Run( file, "dev" );
			const external = tokenOf( open.mock.calls[0]![0] )!;
			await runner.PrepareGamePreview( file );
			const page = tokenOf( await runner.BeginGamePreviewLog( file, 1 ) )!;
			await runner.Run( file, "windows:prod" );
			const exe = calls.find( ( call ) => call.command.endsWith( "Moon.exe" ) );
			const physics = exe?.options.env?.["CSE_PHYSICS_LOG_SESSION"];
			expect( exe?.options.env?.["CSE_PHYSICS_LOG_URL"] ).toMatch( /^http:\/\/127\.0\.0\.1:\d+\/__cse\/logs$/u );
			expect( physics ).toMatch( /^[a-f0-9]{64}$/u );
			expect( new Set( [external, page, physics] ).size ).toBe( 3 );
			await runner.EndGamePreviewLog( file, 1 );
			runner.ReleaseGamePreview( file );
			expect( sessions.Session( page ) ).toBeNull();
			expect( sessions.Session( external ) ).not.toBeNull();
			expect( sessions.Session( physics! ) ).not.toBeNull();
		}
		finally { runner.Dispose(); }
	} );

	it( "revokes one editor's ticket without revoking another window or Dev Run", async () => {
		let sessions!: CSProjectLogSessions;
		let deferIssue = false;
		let finishIssue: (() => void) | undefined;
		const { Spawn, calls } = Spawner( ( call, child ) => {
			sessions = new CSProjectLogSessions( call.options.env!["CSE_DESKTOP_LOG_KEY"]! );
			const server = createServer( ( request, response ) => {
				if ( request.url === ProjectLogSessionsRoute ) {
					if ( deferIssue && request.method === "POST" ) {
						finishIssue = () => sessions.Handle( request, response );
					} else sessions.Handle( request, response );
				}
				else response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const open = vi.fn<(url: string) => void>();
		const runner = new ProjectRunner( {
			CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5,
			RuntimeLogSessions: true,
		} );
		const file = Project();
		const token = ( url: string ) => new URLSearchParams( new URL( url ).hash.slice( 1 ) ).get( "cse-log-session" )!;
		writeFileSync( file, '{"Name":"Moon"}' );
		try {
			await runner.Run( file, "dev" );
			const external = token( open.mock.calls[0]![0] );
			const endpoint = await runner.PrepareGamePreview( file );
			const first = token( await runner.BeginGamePreviewLog( file, 1 ) );
			const second = token( await runner.BeginGamePreviewLog( file, 2 ) );

			expect( new Set( [external, first, second] ).size ).toBe( 3 );
			expect( endpoint ).not.toContain( "#" );
			await runner.EndGamePreviewLog( file, 1 );
			expect( sessions.Session( first ) ).toBeNull();
			expect( sessions.Session( second ) ).not.toBeNull();
			const replay = token( await runner.BeginGamePreviewLog( file, 1 ) );

			expect( replay ).not.toBe( first );
			runner.CloseGamePreviewLogWindow( 1 );
			await vi.waitFor( () => expect( sessions.Session( replay ) ).toBeNull() );
			deferIssue = true;
			const pending = expect( runner.BeginGamePreviewLog( file, 3 ) )
				.rejects.toThrow( "The game log session was closed." );

			await vi.waitFor( () => expect( finishIssue ).toBeTypeOf( "function" ) );
			const stopped = runner.EndGamePreviewLog( file, 3 );

			finishIssue!();
			await Promise.all( [pending, stopped] );
			runner.ReleaseGamePreview( file );
			await vi.waitFor( () => expect( sessions.Session( second ) ).toBeNull() );
			expect( sessions.Session( external ) ).not.toBeNull();
			expect( calls ).toHaveLength( 1 );
		}
		finally { runner.Dispose(); }
	} );

	it( "keeps a shared external Dev Run alive after closing the editor", async () => {
		const open = vi.fn();
		const { Spawn, calls, children } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		const file = Project();
		writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
		try {
			const url = await runner.PrepareGamePreview( file );
			await runner.Run( file, "dev" );
			runner.ReleaseGamePreview( file );
			expect( children[0]!.kill ).not.toHaveBeenCalled();
			expect( open ).toHaveBeenCalledWith( url );
			expect( await runner.PrepareGamePreview( file ) ).toBe( url );
			expect( calls ).toHaveLength( 1 );
		} finally { runner.Dispose(); }
	} );

	it( "cancels a released editor preview before it can spawn and permits immediate reopen", async () => {
		const { Spawn, calls } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5 } );
		const file = Project();
		writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
		try {
			const pending = runner.PrepareGamePreview( file );
			const rejected = expect( pending ).rejects.toThrow( "released" );
			runner.ReleaseGamePreview( file );
			await runner.PrepareGamePreview( file );
			await rejected;
			expect( calls ).toHaveLength( 1 );
		} finally { runner.Dispose(); }
	} );


	it( "prepares a game preview without opening a browser and shares its server", async () => {
		const open = vi.fn();
		const { Spawn, calls } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		const file = Project();
		writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
		const [first, second] = await Promise.all( [runner.PrepareGamePreview( file ), runner.PrepareGamePreview( file )] );
		expect( first ).toBe( second );
		expect( calls ).toHaveLength( 1 );
		expect( calls[0]!.options.env ).toMatchObject( { PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "warn" } );
		expect( open ).not.toHaveBeenCalled();
		expect( ( await Fetch( first, "/" ) ).body ).toBe( "dev" );
		await expect( runner.PrepareGamePreview( join( sandbox, "missing.cseproject" ) ) ).rejects.toThrow( "does not exist" );
		const folder = join( sandbox, "Folder.cseproject" );
		mkdirSync( folder );
		await expect( runner.PrepareGamePreview( folder ) ).rejects.toThrow( "not a file" );
		const other = join( sandbox, "Other.json" );
		writeFileSync( other, "{}" );
		await expect( runner.PrepareGamePreview( other ) ).rejects.toThrow( "Select a .cseproject file" );
		expect( calls ).toHaveLength( 1 );
		for ( const [content, error] of [
			["{", "not JSON"],
			[JSON.stringify( { Name: "Moon", FileVersion: 999 } ), "newer than this engine"],
			[JSON.stringify( { Name: "Moon", Kind: "Program" } ), "program cannot be used"],
		] ) {
			writeFileSync( file, content! );
			await expect( runner.PrepareGamePreview( file ) ).rejects.toThrow( error! );
		}
		expect( calls ).toHaveLength( 1 );
		runner.Dispose();
		await expect( runner.PrepareGamePreview( file ) ).rejects.toThrow( "runner is closed" );
	} );
	it( "does not open a server that exits while the readiness request is in flight", async () => {
		const open = vi.fn();
		const { Spawn } = Spawner( ( call, child ) => {
			const server = createServer( ( _request, response ) => {
				child.Exit( 1 );
				response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		await expect( runner.Run( Project(), "dev" ) ).rejects.toThrow( "the dev server exited" );
		expect( open ).not.toHaveBeenCalled();
		runner.Dispose();
	} );
	it( "does not spawn or open a dev server after disposal during port selection", async () => {
		const open = vi.fn();
		const { Spawn, calls } = Spawner();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn } );
		const run = runner.Run( Project(), "dev" );
		runner.Dispose();
		await expect( run ).rejects.toThrow( "The project runner is closed" );
		expect( calls ).toHaveLength( 0 );
		expect( open ).not.toHaveBeenCalled();
		await expect( runner.Run( Project(), "dev" ) ).rejects.toThrow( "The project runner is closed" );
	} );

	it( "ignores a readiness response after a stop request without an exit event", async () => {
		const open = vi.fn();
		const { Spawn, children } = Spawner( ( call, child ) => {
			child.kill.mockReturnValue( true );
			const server = createServer( ( _request, response ) => {
				runner.Dispose();
				response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		await expect( runner.Run( Project(), "dev" ) ).rejects.toThrow( "The dev server did not start: the project runner is closed" );
		expect( children[0]!.kill ).toHaveBeenCalledTimes( 1 );
		expect( open ).not.toHaveBeenCalled();
	} );

	it( "reports an exit between readiness polls", async () => {
		const open = vi.fn();
		const { Spawn } = Spawner( ( call, child ) => {
			const server = createServer( ( _request, response ) => {
				response.writeHead( 503 ).end();
				setTimeout( () => child.Exit( 3 ), 20 );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 150 } );
		await expect( runner.Run( Project(), "dev" ) ).rejects.toThrow( "the dev server exited with code 3" );
		expect( open ).not.toHaveBeenCalled();
		runner.Dispose();
	} );

	it.each( [true, false] )( "stops an unready server on disposal (exit event: %s)", async emitsExit => {
		const open = vi.fn();
		const { Spawn, calls, children } = Spawner();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		const run = runner.Run( Project(), "dev" );
		await vi.waitFor( () => expect( calls ).toHaveLength( 1 ) );
		if ( !emitsExit ) children[0]!.kill.mockReturnValue( true );
		runner.Dispose();
		await expect( run ).rejects.toThrow( emitsExit
			? "The dev server did not start: the dev server exited"
			: "The dev server did not start: the project runner is closed" );
		expect( children[0]!.kill ).toHaveBeenCalledTimes( 1 );
		expect( open ).not.toHaveBeenCalled();
	} );

	it.each( ["dev", "preview"] as const )( "discards a ready %s URL after disposal", async mode => {
		let ready!: ( url: string ) => void;
		const start = vi.spyOn( ProjectDevServers.prototype, "Start" )
			.mockReturnValueOnce( new Promise<string>( resolve => { ready = resolve; } ) );
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open } );
		try {
			const file = Project();
			writeFileSync( file, JSON.stringify( { Name: "Moon" } ) );
			const pending = mode === "dev" ? runner.Run( file, mode ) : runner.PrepareGamePreview( file );
			runner.Dispose();
			ready( "http://127.0.0.1:5179" );
			await expect( pending ).rejects.toThrow( "The project runner is closed" );
			expect( start ).toHaveBeenCalledWith( file, undefined, undefined, undefined,
				mode === "dev" ? "external" : "editor", undefined );
			expect( open ).not.toHaveBeenCalled();
		} finally {
			runner.Dispose();
			start.mockRestore();
		}
	} );

	it( "concurrent dev runs share startup and wait until the server answers", async () => {
		const open = vi.fn();
		const { Spawn, calls, children } = Spawner();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		const file = Project();
		const first = runner.Run( file, "dev" );
		const second = runner.Run( file, "dev" );
		await vi.waitFor( () => expect( calls ).toHaveLength( 1 ) );
		expect( open ).not.toHaveBeenCalled();
		ServeOnPort( calls[0]!.args, children[0]! );
		await Promise.all( [first, second] );
		expect( calls ).toHaveLength( 1 );
		expect( open ).toHaveBeenCalledTimes( 2 );
		expect( open.mock.calls[0]![0] ).toBe( open.mock.calls[1]![0] );
		runner.Dispose();
	} );
	it( "a Web build is hosted once and opened in the browser; a missing build says to build first", async () => {
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open } );
		const file = Project( "Web/Dev" );
		await expect( runner.Run( file, "web:prod" ) ).rejects.toThrow( "There is no Web Prod build to run here in" );
		await Promise.all( [runner.Run( file, "web:dev" ), runner.Run( file, "web:dev" )] );
		expect( open ).toHaveBeenCalledTimes( 2 );
		expect( open.mock.calls[0]![0] ).toBe( open.mock.calls[1]![0] );
		expect( ( await Fetch( open.mock.calls[0]![0] as string, "/" ) ).body ).toBe( "<p>moon</p>" );
		runner.Dispose();
	} );

	it( "does not open a static build when disposed during server startup", async () => {
		const close = vi.spyOn( Server.prototype, "close" );
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open } );
		const pending = runner.Run( Project( "Web/Dev" ), "web:dev" );
		runner.Dispose();
		await expect( pending ).rejects.toThrow( "The project runner is closed" );
		expect( open ).not.toHaveBeenCalled();
		expect( close ).toHaveBeenCalledTimes( 1 );
	} );

	it( "can retry a Web build after its static server fails to listen", async () => {
		vi.spyOn( Server.prototype, "listen" ).mockImplementationOnce( function ( this: Server ) {
			queueMicrotask( () => this.emit( "error", new Error( "listen failed" ) ) );
			return this;
		} );
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open } );
		const file = Project( "Web/Dev" );
		try {
			await expect( runner.Run( file, "web:dev" ) ).rejects.toThrow( "listen failed" );
			expect( open ).not.toHaveBeenCalled();
			await runner.Run( file, "web:dev" );
			expect( open ).toHaveBeenCalledTimes( 1 );
		} finally {
			runner.Dispose();
		}
	} );

	it( "settles a failed static server startup after disposal", async () => {
		let rejectStartup!: () => void;
		vi.spyOn( Server.prototype, "listen" ).mockImplementationOnce( function ( this: Server ) {
			rejectStartup = () => { this.emit( "error", new Error( "listen failed" ) ); };
			return this;
		} );
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open } );
		const pending = runner.Run( Project( "Web/Dev" ), "web:dev" );
		runner.Dispose();
		rejectStartup();
		await expect( pending ).rejects.toThrow( "listen failed" );
		expect( open ).not.toHaveBeenCalled();
	} );

	it( "a desktop build's executable runs, left to run on its own", async () => {
		const { Spawn, calls, children } = Spawner();
		const file = Project( "Windows/Prod" );
		await new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, Platform: "win32" } ).Run( file, "windows:prod" );
		const directory = join( sandbox, "Moon", "Binaries", "Windows", "Prod" );
		expect( calls[0] ).toMatchObject( { command: join( directory, "Moon.exe" ), args: [], options: { cwd: directory, detached: true } } );
		expect( calls[0]!.options.env!["ELECTRON_RUN_AS_NODE"] ).toBeUndefined();
		expect( children[0]!.unref ).toHaveBeenCalled();
		// a failure to start is the window not appearing, not a crash of the app
		expect( () => children[0]!.emit( "error", new Error( "no electron" ) ) ).not.toThrow();
		// another system's build doesn't run here
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, Platform: "linux" } ).Run( file, "windows:prod" ) ).rejects.toThrow( "There is no Windows Prod build to run here" );
	} );

	it( "dev starts the Core's dev server for the project once, and opens it when it answers", async () => {
		const open = vi.fn();
		const { Spawn, calls, children } = Spawner( ( call, child ) => ServeOnPort( call.args, child ) );
		const file = Project();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn } );
		await runner.Run( file, "dev" );
		await runner.Run( file, "dev" );
		expect( calls ).toHaveLength( 1 );
		expect( calls[0] ).toMatchObject( { args: [ "exec", "vite", "--host", "127.0.0.1", "--port", expect.any( String ), "--strictPort", "--logLevel", "info" ], options: { cwd: "/core" } } );
		expect( calls[0]!.options.env!["CSE_PROJECT"] ).toBe( file );
		expect( open ).toHaveBeenCalledWith( `http://127.0.0.1:${ calls[0]!.args[5] }/` );
		// once it has stopped, the next run starts it again
		children[0]!.Exit( 0 );
		await runner.Run( file, "dev" );
		expect( calls ).toHaveLength( 2 );
		runner.Dispose();
		expect( children[1]!.kill ).toHaveBeenCalled();
	} );

	it( "a dev server that fails to start or exits says so; one that never answers is stopped", async () => {
		const file = Project();
		const failing = Spawner( ( _call, child ) => queueMicrotask( () => child.emit( "error", new Error( "pnpm not found" ) ) ) );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: failing.Spawn, DevPollMs: 5 } ).Run( file, "dev" ) )
			.rejects.toThrow( "The dev server did not start: pnpm not found" );
		const exiting = Spawner( ( _call, child ) => queueMicrotask( () => child.Exit( 1 ) ) );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: exiting.Spawn, DevPollMs: 5 } ).Run( file, "dev" ) )
			.rejects.toThrow( "The dev server did not start: the dev server exited with code 1" );
		const silent = Spawner();
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: silent.Spawn, DevPollMs: 5, DevPollAttempts: 2 } ).Run( file, "dev" ) )
			.rejects.toThrow( "The dev server did not answer in 0.01 seconds" );
		expect( silent.children[0]!.kill ).toHaveBeenCalled();
	} );


	it( "does not accept a foreign HTTP server on the requested dev port", async () => {
		const open = vi.fn();
		const { Spawn, children } = Spawner( ( call ) => {
			const server = createServer( ( _request, response ) => response.end( "foreign" ) );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 20, DevPollAttempts: 5 } );
		try {
			await expect( runner.Run( Project(), "dev" ) ).rejects.toThrow( "did not answer" );
			expect( open ).not.toHaveBeenCalled();
			expect( children[0]!.kill ).toHaveBeenCalled();
		} finally { runner.Dispose(); }
	} );


	it( "includes bounded real child diagnostics when dev startup fails", async () => {
		const file = Project();
		const { Spawn } = Spawner( ( _call, child ) => queueMicrotask( () => {
			child.stdout?.emit( "data", Buffer.from( "OLD-MARKER\n" + "x".repeat( 20000 ) ) );
			child.stderr?.emit( "data", Buffer.from( "\nVite configuration failed: invalid module rules\n" ) );
			child.Exit( 1 );
		} ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5 } );
		try {
			const error = await runner.Run( file, "dev" ).catch( ( failure: Error ) => failure );
			expect( error ).toBeInstanceOf( Error );
			const message = ( error as Error ).message;
			expect( message ).toContain( "the dev server exited with code 1" );
			expect( message ).toContain( "Vite configuration failed: invalid module rules" );
			expect( message ).not.toContain( "OLD-MARKER" );
			expect( message.length ).toBeLessThan( 9000 );
		} finally { runner.Dispose(); }
	} );

	it( "bounds a stalled HTTP probe by the total startup deadline and closes its socket", async () => {
		const file = Project();
		const open = vi.fn();
		const accepted = vi.fn();
		const closed = vi.fn();
		const mute = Spawner( ( call, child ) => {
			const server = createSocketServer( socket => {
				accepted();
				socket.once( "close", closed );
				socket.resume();
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[5] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn: mute.Spawn, DevPollMs: 20, DevPollAttempts: 5 } );
		try {
			const start = performance.now();
			await expect( runner.Run( file, "dev" ) ).rejects.toThrow( "did not answer in 0.1 seconds" );
			expect( performance.now() - start ).toBeLessThan( 500 );
			expect( accepted ).toHaveBeenCalled();
			await vi.waitFor( () => expect( closed ).toHaveBeenCalled() );
			expect( open ).not.toHaveBeenCalled();
			expect( mute.children[0]!.kill ).toHaveBeenCalledTimes( 1 );
		} finally { runner.Dispose(); }
	}, 5000 );
} );

describe( "ProjectRunner: building", () => {
	/** A fake `pnpm exec vite build` that writes the site into CSE_OUT_DIR and exits with `code`. */
	const Builder = ( code = 0, site = true ) => Spawner( ( call, child ) => {
		queueMicrotask( () => {
			const out = call.options.env!["CSE_OUT_DIR"]!;
			if ( site ) {
				mkdirSync( out, { recursive: true } );
				writeFileSync( join( out, "index.html" ), "" );
			}
			child.stdout?.emit( "data", Buffer.from( "vite v8 building\n" ) );
			child.stderr?.emit( "data", Buffer.from( "error: something broke\n" ) );
			child.Exit( code );
		} );
	} );

	it( "builds with the Core's Vite into the project's Binaries; Dev in development mode; a desktop build: Data/, the shell packaged beside it", async () => {
		const file = Project();
		const builder = Builder();
		const packaged = vi.fn( async ( options: { Output: string; Name: string; } ) => join( options.Output, `${ options.Name }.exe` ) );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: builder.Spawn, Package: packaged, Platform: "win32" } );
		const web = await runner.Build( file, "Web", "Prod" );
		expect( web.Directory ).toBe( join( sandbox, "Moon", "Binaries", "Web", "Prod" ) );
		expect( builder.calls[0] ).toMatchObject( { command: Pnpm, args: [ "exec", "vite", "build" ], options: { cwd: "/core" } } );
		expect( builder.calls[0]!.options.env ).toMatchObject( { CSE_PROJECT: file, CSE_OUT_DIR: web.Directory, CSE_PLATFORM: "Web" } );
		expect( web.Executable ).toBeUndefined();
		// a Dev build for Windows: the site in Data/, its source maps beside the folder, the shell (logging, with the profiler) packaged
		const directory = join( sandbox, "Moon", "Binaries", "Windows", "Dev" );
		mkdirSync( join( directory, "Data.Symbols" ), { recursive: true } );
		mkdirSync( join( `${ directory }.Symbols` ), { recursive: true } );
		const dev = await runner.Build( file, "Windows", "Dev" );
		expect( builder.calls[1]!.args ).toEqual( [ "exec", "vite", "build", "--mode", "development" ] );
		// the modules' rules files may decide by the platform
		expect( builder.calls[1]!.options.env ).toMatchObject( { CSE_PLATFORM: "Desktop", CSE_OUT_DIR: join( directory, "Data" ) } );
		expect( [ existsSync( join( directory, "Data.Symbols" ) ), existsSync( `${ directory }.Symbols` ) ] ).toEqual( [ false, true ] );
		const shell = join( sandbox, "Moon", "Intermediate", "Shell", "Windows", "Dev" );
		expect( JSON.parse( readFileSync( join( shell, "package.json" ), "utf8" ) ) ).toMatchObject( { cseLogs: true, cseLogConfiguration: "Dev" } );
		expect( dev ).toEqual( { Directory: directory, Executable: join( directory, "Moon.exe" ) } );
		expect( packaged ).toHaveBeenCalledWith( { App: shell, Output: directory, Name: "Moon", Id: "com.criticalsuccess.moon", Platform: "win32" } );
		// a Test build: Vite's test mode (hardened, with the console)
		await runner.Build( file, "Web", "Test" );
		expect( builder.calls[2]!.args ).toEqual( [ "exec", "vite", "build", "--mode", "test" ] );
		// Prod: retain historical logs, enable writable host diagnostics, no profiler
		const prod = join( sandbox, "Moon", "Binaries", "Windows", "Prod" );
		mkdirSync( join( prod, "Logs" ), { recursive: true } );
		writeFileSync( join( prod, "Logs", "main.log" ), "historical diagnostics" );
		await runner.Build( file, "Windows", "Prod" );
		expect( readFileSync( join( prod, "Logs", "main.log" ), "utf8" ) ).toBe( "historical diagnostics" );
		expect( JSON.parse( readFileSync( join( sandbox, "Moon", "Intermediate", "Shell", "Windows", "Prod", "package.json" ), "utf8" ) ) ).toEqual( { name: "moon", version: "1.0.0", main: "electron-main.cjs", cseLogConfiguration: "Prod" } );
		// Linux on Windows: packaged in WSL; this machine's native physics stays out of it
		const wsl = vi.fn( async ( options: { Output: string; Name: string; } ) => join( options.Output, `${ options.Name }.AppImage` ) );
		const linuxSite = join( sandbox, "Moon", "Binaries", "Linux", "Test", "Data" );
		const native = Spawner( ( call, child ) => queueMicrotask( () => {
			mkdirSync( join( call.options.env!["CSE_OUT_DIR"]!, "physics-native" ), { recursive: true } );
			writeFileSync( join( call.options.env!["CSE_OUT_DIR"]!, "index.html" ), "" );
			child.Exit( 0 );
		} ) );
		const linux = await new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: native.Spawn, Package: packaged, PackageInWsl: wsl, Platform: "win32" } ).Build( file, "Linux", "Test" );
		expect( wsl ).toHaveBeenCalledWith( expect.objectContaining( { Output: join( sandbox, "Moon", "Binaries", "Linux", "Test" ), Platform: "linux" } ) );
		expect( linux.Executable ).toBe( join( sandbox, "Moon", "Binaries", "Linux", "Test", "Moon.AppImage" ) );
		expect( existsSync( join( linuxSite, "physics-native" ) ) ).toBe( false );
		expect( JSON.parse( readFileSync( join( sandbox, "Moon", "Intermediate", "Shell", "Linux", "Test", "package.json" ), "utf8" ) ) ).toMatchObject( { cseLogConfiguration: "Test", cseLogs: true } );
		// on Linux, Linux's own; Windows only on Windows, nothing on macOS (refused before building)
		await new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: Builder().Spawn, Package: packaged, Platform: "linux" } ).Build( file, "Linux", "Prod" );
		expect( packaged ).toHaveBeenLastCalledWith( expect.objectContaining( { Platform: "linux" } ) );
		const none = Builder();
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: none.Spawn, Package: packaged, Platform: "linux" } ).Build( file, "Windows", "Prod" ) ).rejects.toThrow( "A Windows build is made on Windows, not here" );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: none.Spawn, Platform: "darwin" } ).Build( file, "Linux", "Prod" ) ).rejects.toThrow( "A Linux build is made on Linux (or on Windows, in WSL), not here" );
		expect( none.calls ).toEqual( [] );
	} );

	it( "a failed build reports the end of its output; pnpm that won't start, or a build without a page, are errors too", async () => {
		const file = Project();
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: Builder( 2 ).Spawn } ).Build( file, "Web", "Dev" ) )
			.rejects.toThrow( "The build failed (exit code 2):\nvite v8 building\nerror: something broke" );
		const missing = Spawner( ( _call, child ) => queueMicrotask( () => child.emit( "error", new Error( "ENOENT" ) ) ) );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: missing.Spawn } ).Build( file, "Web", "Dev" ) )
			.rejects.toThrow( "Could not start pnpm: ENOENT" );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: Builder( 0, false ).Spawn } ).Build( file, "Web", "Prod" ) )
			.rejects.toThrow( "has no index.html" );
	} );

	it( "a process without output streams is fine", async () => {
		const file = Project();
		const quiet = Spawner( ( call, child ) => {
			( child as { stdout: unknown; } ).stdout = null;
			( child as { stderr: unknown; } ).stderr = null;
			queueMicrotask( () => {
				mkdirSync( call.options.env!["CSE_OUT_DIR"]!, { recursive: true } );
				writeFileSync( join( call.options.env!["CSE_OUT_DIR"]!, "index.html" ), "" );
				child.Exit( 0 );
			} );
		} );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: quiet.Spawn } ).Build( file, "Web", "Dev" ) ).resolves.toBeDefined();
	} );

	it( "on Windows pnpm runs through the shell (it finds pnpm.exe or pnpm.cmd)", async () => {
		const platform = Object.getOwnPropertyDescriptor( process, "platform" )!;
		Object.defineProperty( process, "platform", { value: "win32" } );
		try {
			vi.resetModules();
			const { ProjectRunner: WindowsRunner } = await import( "../Source/Main/ProjectRunner" );
			const builder = Builder();
			await new WindowsRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: builder.Spawn } ).Build( Project(), "Web", "Dev" );
			expect( builder.calls[0] ).toMatchObject( { command: "pnpm", options: { shell: true } } );
		} finally {
			Object.defineProperty( process, "platform", platform );
		}
	} );
} );

describe( "programs (S6-14)", () => {
	/** A program's project: Kind Program in its .cseproject. */
	function Program(): string {
		const file = join( sandbox, "Hello", "Hello.cseproject" );
		mkdirSync( join( sandbox, "Hello" ), { recursive: true } );
		writeFileSync( file, JSON.stringify( { Name: "Hello", Kind: "Program" } ) );
		return file;
	}

	/** Plays the three passes of the program build: the page (index.html), main.cjs, preload.cjs. */
	const ProgramBuilder = () => Spawner( ( call, child ) => {
		queueMicrotask( () => {
			const out = call.options.env?.["CSE_OUT_DIR"];
			// Electron itself (the dev window): nothing to play.
			if ( out === undefined || call.options.env?.["CSE_PROGRAM_URL"] ) return;
			mkdirSync( out, { recursive: true } );
			const mode = call.args.includes( "--mode" ) ? call.args[call.args.indexOf( "--mode" ) + 1] : "page";
			if ( call.args.includes( "build" ) ) writeFileSync( join( out, mode === "page" ? "index.html" : `${ mode! }.cjs` ), "" );
			else ServeOnPort( call.args, child );
			if ( call.args.includes( "build" ) ) child.Exit( 0 );
		} );
	} );

	it( "are told by their Kind", () => {
		expect( IsProgram( Program() ) ).toBe( true );
		expect( IsProgram( Project() ) ).toBe( false );
		expect( IsProgram( join( sandbox, "missing.cseproject" ) ) ).toBe( false );
	} );

	it( "build for the desktop only, with @cse/program's Vite in three passes, all in an .exe on Windows", async () => {
		const file = Program();
		const builder = ProgramBuilder();
		const packaged = vi.fn( async ( options: { Output: string; Name: string; } ) => {
			writeFileSync( join( options.Output, `${ options.Name }.exe` ), "" );
			return join( options.Output, `${ options.Name }.exe` );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: builder.Spawn, Package: packaged, Platform: "win32" } );
		await expect( runner.Build( file, "Web", "Prod" ) ).rejects.toThrow( /desktop only/ );
		expect( runner.Availability( file )["windows:prod"] ).toBe( false );
		mkdirSync( join( sandbox, "Hello", "Binaries", "Windows", "Prod" ), { recursive: true } );
		const built = await runner.Build( file, "Windows", "Prod" );
		const shell = join( sandbox, "Hello", "Intermediate", "Shell", "Windows", "Prod" );
		const config = [ "--configLoader", "runner", "--config", "Build/vite.program.config.ts" ];
		expect( builder.calls.map( ( c ) => c.args ) ).toEqual( [
			[ "exec", "vite", "build", ...config ],
			[ "exec", "vite", "build", ...config, "--mode", "main" ],
			[ "exec", "vite", "build", ...config, "--mode", "preload" ],
		] );
		expect( builder.calls[0]!.options.cwd ).toBe( join( "/core", "../Modules/Engine/Program" ) );
		expect( builder.calls[0]!.options.env ).toMatchObject( { CSE_PROJECT: file, CSE_OUT_DIR: shell, CSE_CONFIGURATION: "Prod" } );
		expect( existsSync( join( shell, "electron-main.cjs" ) ) ).toBe( false );
		expect( packaged ).toHaveBeenCalledWith( expect.objectContaining( { App: shell, Output: built.Directory } ) );
		expect( built.Executable ).toBe( join( sandbox, "Hello", "Binaries", "Windows", "Prod", "Hello.exe" ) );
		expect( runner.Availability( file ) ).toMatchObject( { "dev": true, "web:prod": false, "windows:dev": false, "windows:prod": true } );
		// A folder of its own for @cse/program when the tools say so.
		const own = ProgramBuilder();
		mkdirSync( join( sandbox, "Hello", "Binaries", "Linux", "Dev" ), { recursive: true } );
		await new ProjectRunner( { CoreDirectory: "/core", ProgramDirectory: "/program", Open: vi.fn(), Spawn: own.Spawn, Package: packaged, Platform: "linux" } ).Build( file, "Linux", "Dev" );
		expect( own.calls[0]!.options.cwd ).toBe( "/program" );
		// a page that wasn't made
		const empty = Spawner( ( _call, child ) => queueMicrotask( () => child.Exit( 0 ) ) );
		await expect( new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn: empty.Spawn, Package: packaged, Platform: "win32" } ).Build( file, "Windows", "Dev" ) ).rejects.toThrow( "has no index.html" );
	} );

	it( "run in development in their own Electron window on the dev server's page", async () => {
		const file = Program();
		const builder = ProgramBuilder();
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn: builder.Spawn, ElectronPath: "/bin/electron", DevPollMs: 5 } );
		await runner.Run( file, "dev" );
		const shell = join( sandbox, "Hello", "Intermediate", "Shell", "DevShell" );
		expect( builder.calls[0]!.args.slice( 0, 6 ) ).toEqual( [ "exec", "vite", "--configLoader", "runner", "--config", "Build/vite.program.config.ts" ] );
		expect( builder.calls[0]!.options.env ).toMatchObject( { CSE_PROJECT: file, CSE_OUT_DIR: shell, CSE_CONFIGURATION: "Dev" } );
		expect( builder.calls.slice( 1, 3 ).map( ( c ) => c.args.at( -1 ) ) ).toEqual( [ "main", "preload" ] );
		expect( JSON.parse( readFileSync( join( shell, "package.json" ), "utf8" ) ) ).toEqual( { name: "hello", productName: "Hello", version: "1.0.0", main: "main.cjs" } );
		const electron = builder.calls[3]!;
		expect( electron.command ).toBe( "/bin/electron" );
		expect( electron.args ).toEqual( [ shell ] );
		expect( electron.options.env!["CSE_PROGRAM_URL"] ).toMatch( /^http:\/\/127\.0\.0\.1:\d+\/$/ );
		expect( open ).not.toHaveBeenCalled();
		runner.Dispose();
		// The tools' own Electron by default; a window that fails to start is not the tools' failure.
		const fresh = ProgramBuilder();
		const plain = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn: fresh.Spawn, DevPollMs: 5 } );
		await plain.Run( Program(), "dev" );
		expect( fresh.calls[3]!.command ).toBe( process.execPath );
		fresh.children[3]!.emit( "error", new Error( "no electron" ) );
		plain.Dispose();
	} );

	it.each( [ "main", "preload" ] )( "does not launch Electron when disposed during %s compilation", async ( disposeAfter ) => {
		const builder = Spawner( ( call, child ) => {
			if ( !call.args.includes( "build" ) ) {
				ServeOnPort( call.args, child );
				return;
			}
			queueMicrotask( () => {
				if ( call.args.at( -1 ) === disposeAfter ) runner.Dispose();
				child.Exit( 0 );
			} );
		} );
		const runner = new ProjectRunner( {
			CoreDirectory: "/core", Open: vi.fn(), Spawn: builder.Spawn, DevPollMs: 5,
		} );

		try {
			await expect( runner.Run( Program(), "dev" ) )
				.rejects.toThrow( "The project runner is closed" );
			expect( builder.calls.slice( 1 ).map( ( call ) => call.args.at( -1 ) ) )
				.toEqual( disposeAfter === "main" ? [ "main" ] : [ "main", "preload" ] );
		} finally {
			runner.Dispose();
		}
	} );
} );

describe.each( [
	{ kind: "compile status", endpoint: "/__cse/scripts-status", method: "ReadGameCompileStatus", extra: {} },
	{ kind: "script catalog", endpoint: "/__cse/script-catalog", method: "ReadGameScriptCatalog", extra: { entries: [] } },
] as const )( "editor-owned $kind", ({ endpoint, method, extra }) => {
	const status = {
		state: "building", revision: 1, completed: 0, successful: 0,
		error: null, ...extra,
	};
	const managed = {
		state: "absent", revision: 0, completed: 0, successful: 0,
		error: null, catalog: null,
	};
	const responseFor = (revision: number) => method === "ReadGameScriptCatalog"
		? { status: { ...status, revision }, managed }
		: { ...status, revision };
	const expectedFor = (revision: number) => method === "ReadGameScriptCatalog"
		? { server: expect.any(Number), status: { ...status, revision }, managed }
		: { server: expect.any(Number), status: { ...status, revision } };

	it( "reads only the existing project server, never opens or starts one", async () => {
		const seen: string[] = [];
		const { Spawn, calls } = Spawner( ( call, child ) => {
			const name = call.options.env!["CSE_PROJECT"]!;
			const server = createServer( ( request, response ) => {
				if ( request.url === endpoint ) {
					seen.push( name );
					response.setHeader( "Content-Type", "application/json" );
					response.end( JSON.stringify(
						responseFor( name.includes( "Sun" ) ? 2 : 1 ),
					) );
				}
				else response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const open = vi.fn();
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: open, Spawn, DevPollMs: 5 } );
		const moon = Project();
		writeFileSync( moon, JSON.stringify( { Name: "Moon" } ) );
		const sun = join( sandbox, "Sun.cseproject" );
		writeFileSync( sun, JSON.stringify( { Name: "Sun" } ) );

		try {
			expect( await runner[method]( moon ) ).toBeNull();
			expect( calls ).toHaveLength( 0 );
			const start = runner.PrepareGamePreview( moon );
			expect( await runner[method]( moon ) ).toBeNull();
			await start;
			const first = await runner[method]( moon );
			expect( first ).toEqual( expectedFor( 1 ) );
			await runner.PrepareGamePreview( sun );
			const second = await runner[method]( sun );
			expect( second ).toEqual( expectedFor( 2 ) );
			expect( second!.server ).not.toBe( first!.server );
			expect( await runner[method]( moon ) ).toEqual( first );
			await runner.Run( moon, "dev" );
			runner.ReleaseGamePreview( moon );
			expect( await runner[method]( moon ) ).toBeNull();
			expect( seen ).toEqual( [moon, sun, moon] );
			expect( calls ).toHaveLength( 2 );
			expect( open ).toHaveBeenCalledOnce();
			runner.ReleaseGamePreview( sun );
			await runner.PrepareGamePreview( sun );
			expect( ( await runner[method]( sun ) )!.server ).not.toBe( second!.server );
		} finally { runner.Dispose(); }
	} );

	it( "discards a response after release, even if an external lease survives", async () => {
		let finish!: () => void;
		let requested = false;
		const { Spawn } = Spawner( ( call, child ) => {
			const server = createServer( ( request, response ) => {
				if ( request.url === endpoint ) {
					requested = true;
					finish = () => response.end( JSON.stringify( responseFor( 1 ) ) );
					response.setHeader( "Content-Type", "application/json" );
				}
				else response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const runner = new ProjectRunner( { CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5 } );
		const moon = Project();
		writeFileSync( moon, JSON.stringify( { Name: "Moon" } ) );

		try {
			await runner.PrepareGamePreview( moon );
			await runner.Run( moon, "dev" );
			const pending = runner[method]( moon );
			await vi.waitFor( () => expect( requested ).toBe( true ) );
			runner.ReleaseGamePreview( moon );
			await runner.PrepareGamePreview( moon );
			finish();
			expect( await pending ).toBeNull();
		} finally { runner.Dispose(); }
	} );
} );

describe( "editor-owned project log", () => {
	it( "reads the owned server and keeps each project's descriptor", async () => {
		const seen: string[] = [];
		const { Spawn, calls } = Spawner( ( call, child ) => {
			const name = call.options.env!["CSE_PROJECT"]!;
			const server = createServer( ( request, response ) => {
				const url = new URL( request.url ?? "/", "http://127.0.0.1" );

				if ( url.pathname === "/__cse/logs" ) {
					seen.push( `${ name }?after=${ url.searchParams.get( "after" ) }` );
					const after = Number( url.searchParams.get( "after" ) );

					response.setHeader( "Content-Type", "application/json" );
					response.end( JSON.stringify( {
						records: after >= 1 ? [] : [ {
							Sequence: 1,
							Time: "2026-12-05T00:00:00.000Z",
							Severity: "Info",
							Category: "Server",
							Message: "Project server ready",
							Project: name,
						} ],
					} ) );
				}
				else response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen(
				Number( call.args[call.args.indexOf( "--port" ) + 1] ),
				"127.0.0.1",
			);
			servers.push( server );
		} );
		const runner = new ProjectRunner( {
			CoreDirectory: "/core", Open: vi.fn(), Spawn, DevPollMs: 5,
		} );
		const moon = Project();

		writeFileSync( moon, JSON.stringify( { Name: "Moon" } ) );
		const sun = join( sandbox, "Sun.cseproject" );

		writeFileSync( sun, JSON.stringify( { Name: "Sun" } ) );
		try {
			expect( await runner.ReadProjectLogs( moon ) ).toBeNull();
			expect( calls ).toHaveLength( 0 );
			await runner.PrepareGamePreview( moon );
			const first = await runner.ReadProjectLogs( moon );

			expect( first ).toEqual( {
				server: expect.any( Number ),
				records: [ expect.objectContaining( {
					Message: "Project server ready", Project: moon,
				} ) ],
				dropped: 0,
			} );
			expect( await runner.ReadProjectLogs( moon, 1 ) ).toEqual( {
				server: first!.server, records: [], dropped: 0,
			} );
			await runner.PrepareGamePreview( sun );
			expect( await runner.ReadProjectLogs( sun ) ).toEqual( {
				server: expect.any( Number ),
				records: [ expect.objectContaining( { Project: sun } ) ],
				dropped: 0,
			} );
			runner.ReleaseGamePreview( moon );
			expect( await runner.ReadProjectLogs( moon ) ).toBeNull();
			expect( seen ).toEqual( [
				`${ moon }?after=0`, `${ moon }?after=1`, `${ sun }?after=0`,
			] );
		} finally { runner.Dispose(); }
	} );
} );

describe( "dev server ownership boundaries", () => {
	it( "cleans up failed launch before retry and never reads external-only status", async () => {
		const file = Project();
		let attempts = 0;
		const { Spawn, calls, children } = Spawner( ( call, child ) => {
			if ( ++attempts === 1 ) throw new Error( "spawn failed" );
			ServeOnPort( call.args, child );
		} );
		const dev = new ProjectDevServers( { CoreDirectory: "/core", DevPollMs: 5 }, Spawn );
		const platform = Object.getOwnPropertyDescriptor( process, "platform" )!;
		try {
			Object.defineProperty( process, "platform", { value: "linux" } );
			expect( await dev.ReadCompileStatus( file ) ).toBeNull();
			Object.defineProperty( process, "platform", platform );
			dev.Release( file, "external" );
			await expect( dev.Start( file ) ).rejects.toThrow( "spawn failed" );
			await dev.Start( file );
			expect( await dev.ReadCompileStatus( file ) ).toBeNull();
			expect( calls ).toHaveLength( 2 );
			dev.Release( file, "external" );
			expect( children[1]!.kill ).toHaveBeenCalledOnce();
			dev.Dispose();
			await expect( dev.Start( file ) ).rejects.toThrow( "runner is closed" );
		} finally {
			Object.defineProperty( process, "platform", platform );
			dev.Dispose();
		}
	} );

	it.each( [true, false] )( "cancels the editor lease %s during readiness without an exit event", async inFlight => {
		const file = Project();
		const { Spawn, calls, children } = Spawner( ( call, child ) => {
			child.kill.mockReturnValue( true );
			if ( !inFlight ) return;
			const server = createServer( ( _request, response ) => {
				dev.Release( file, "editor" );
				response.end( "dev" );
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const dev = new ProjectDevServers( { CoreDirectory: "/core", DevPollMs: 10 }, Spawn );
		try {
			const pending = dev.Start( file, undefined, undefined, undefined, "editor" );
			const rejected = expect( pending ).rejects.toThrow( "the game dev server was released" );
			if ( !inFlight ) {
				await vi.waitFor( () => expect( calls ).toHaveLength( 1 ) );
				dev.Release( file, "editor" );
			}
			await rejected;
			expect( children[0]!.kill ).toHaveBeenCalledOnce();
			expect( await dev.ReadCompileStatus( file ) ).toBeNull();
		} finally { dev.Dispose(); }
	} );

	it( "reports a current transport failure but suppresses an obsolete failure", async () => {
		const file = Project();
		let requests = 0;
		let finish!: () => void;
		const { Spawn } = Spawner( ( call, child ) => {
			const server = createServer( ( request, response ) => {
				if ( request.url !== "/__cse/scripts-status" ) {
					response.end( "dev" );
					return;
				}
				requests++;
				finish = () => response.end( "not JSON" );
				if ( requests === 1 ) finish();
			} );
			AnnounceDevServer( server, call.args, child );
			server.listen( Number( call.args[call.args.indexOf( "--port" ) + 1] ), "127.0.0.1" );
			servers.push( server );
		} );
		const dev = new ProjectDevServers( { CoreDirectory: "/core", DevPollMs: 5 }, Spawn );
		try {
			await dev.Start( file, undefined, undefined, undefined, "editor" );
			await expect( dev.ReadCompileStatus( file ) ).rejects.toThrow( "did not return JSON" );
			const pending = dev.ReadCompileStatus( file );
			await vi.waitFor( () => expect( requests ).toBe( 2 ) );
			dev.Release( file, "editor" );
			finish();
			expect( await pending ).toBeNull();
		} finally { dev.Dispose(); }
	} );
} );
