// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	GetPageUi,
	LinkPageUi,
	SetPageConsole,
} from "../Source/Engine/Core/PageUi";
import { EConsoleMode } from "../Source/Engine/Diagnostics/Console/DevConsole";
import { DecodeTrace } from "../Source/Engine/Diagnostics/CseTrace";
import { DiagnosticsInit } from "../Source/Engine/Diagnostics/DiagnosticsAgent";
import {
	BrowserConsolePage, CSDevConsoleBridge, type IConsolePage, type IConsoleWorkers,
	type IDesktopProfiler,
} from "../Source/Workers/OrchestratorUtils/DevConsoleBridge";
import {
	ProfilingDirectory, SaveTrace, TraceFileName, TraceSavePlugin,
	TraceSaveRoute,
} from "../BuildTools/TraceSavePlugin";
import { CreateInitialUiState } from "../Source/Workers/Protocol/UiProtocol";

function Worker() {
	return { postMessage: vi.fn() };
}

function Workers( remote = false ): IConsoleWorkers
	& Record<
		string,
		{ postMessage: ReturnType<typeof vi.fn>; } | null | boolean
	> {
	return {
		RenderWorker: Worker(), GameLogicWorker: Worker(), UiWorker: Worker(),
		PhysicsWorker: Worker(), PhysicsRemote: remote, AudioWorker: null,
		SdfWorker: Worker(),
	};
}

function Page( overrides: Partial<IConsolePage> = {} ) {
	const keys: ( ( event: KeyboardEvent ) => void )[] = [];
	const stored = new Map<string, string>();
	const page: IConsolePage = {
		addEventListener: ( _, listener ) => keys.push( listener ),
		cseDesktop: undefined,
		fetch: vi.fn(
			() => Promise.resolve(
				{
					ok: true,
					text: () => Promise.resolve(
						"C:/Game/Saved/Profiling/t.csetrace",
					),
				},
			),
		),
		Download: vi.fn(),
		Storage: {
			getItem: ( key ) => stored.get( key ) ?? null,
			setItem: ( key, value ) => stored.set( key, value ),
		},
		Title: "Coin Hunt",
		...overrides,
	};

	return {
		Page: page,
		Stored: stored,
		Key: ( code: string, extra: Partial<KeyboardEvent> = {} ) => {
			const event = {
				code,
				repeat: false,
				ctrlKey: false,
				altKey: false,
				metaKey: false,
				shiftKey: false,
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
				...extra,
			} as unknown as KeyboardEvent;

			for ( const listener of keys ) {
				listener( event );
			}
			return event;
		},
	};
}

/** Runs the console's async work. */
const Settle = () => new Promise( ( resolve ) => setTimeout( resolve, 20 ) );

describe( "DevConsoleBridge", () => {
	afterEach( () => {
		SetPageConsole( null );
		vi.unstubAllGlobals();
	} );

	it( "attaches diagnostics when deferred gameplay workers start", () => {
		const workers = Workers();
		workers.RenderWorker = null;
		workers.PhysicsWorker = null;
		workers.SdfWorker = null;
		const bridge = new CSDevConsoleBridge(
			workers, () => undefined, Page().Page,
		);
		const render = Worker();
		const physics = Worker();
		const before = bridge.Hub.Threads;

		workers.OnGameplayWorkerStarted!( render as unknown as globalThis.Worker );
		workers.OnGameplayWorkerStarted!( physics as unknown as globalThis.Worker );
		for ( const worker of [render, physics] ) {
			expect( worker.postMessage ).toHaveBeenCalledOnce();
			expect( worker.postMessage.mock.calls[0]![0] ).toMatchObject( {
				type: DiagnosticsInit,
			} );
		}
		expect( bridge.Hub.Threads ).toBe( before + 2 );
	} );
	it(
		"links every worker there is (not the remote physics) and the page "
			+ "itself",
		() => {
			const workers = Workers( true );
			const bridge = new CSDevConsoleBridge(
				workers,
				() => undefined,
				Page().Page,
			);

			for ( const name of [
				"RenderWorker",
				"GameLogicWorker",
				"UiWorker",
				"SdfWorker",
			] ) {
				expect(
					( workers[name] as {
						postMessage: ReturnType<typeof vi.fn>;
					} ).postMessage.mock.calls[0]![0],
				)
					.toMatchObject( { type: DiagnosticsInit } );
			}
			expect(
				( workers["PhysicsWorker"] as {
					postMessage: ReturnType<typeof vi.fn>;
				} ).postMessage,
			).not.toHaveBeenCalled();
			expect( bridge.Hub.Threads ).toBe( 5 );
			expect(
				new CSDevConsoleBridge(
					Workers(),
					() => undefined,
					Page().Page,
				).Hub.Threads,
			).toBe( 6 );
		},
	);

	it(
		"opens on the console key before the game sees it, and lets go of held "
			+ "keys",
		() => {
			const page = Page();
			const release = vi.fn();
			const bridge = new CSDevConsoleBridge(
				Workers(),
				release,
				page.Page,
			);

			LinkPageUi(
				{
					State: CreateInitialUiState(),
					Actions: {
						Resume: vi.fn(),
						SelectScene: vi.fn(),
						Pause: vi.fn(),
						SetTouchMode: vi.fn(),
					},
				},
				"Game",
			);
			expect( GetPageUi()!.Console ).toBe( bridge.Console );
			const event = page.Key( "Backquote" );

			expect( event.preventDefault ).toHaveBeenCalled();
			expect( event.stopPropagation ).toHaveBeenCalled();
			expect( bridge.Console.Mode ).toBe( EConsoleMode.Typing );
			expect( release ).toHaveBeenCalledTimes( 1 );
			page.Key( "Backquote" );
			expect( bridge.Console.Mode ).toBe( EConsoleMode.Open );
			expect( release ).toHaveBeenCalledTimes( 1 );
			for ( const extra of [
				{ repeat: true },
				{ ctrlKey: true },
				{ altKey: true },
				{ metaKey: true },
				{ shiftKey: true },
			] ) {
				page.Key( "Backquote", extra );
			}
			expect( page.Key( "KeyW" ).preventDefault ).not.toHaveBeenCalled();
			expect( bridge.Console.Mode ).toBe( EConsoleMode.Open );
		},
	);

	it(
		"tells the page's UI when the console comes, and at once once it has",
		() => {
			LinkPageUi(
				{
					State: CreateInitialUiState(),
					Actions: {
						Resume: vi.fn(),
						SelectScene: vi.fn(),
						Pause: vi.fn(),
						SetTouchMode: vi.fn(),
					},
				},
				"Game",
			);
			const early = vi.fn();

			GetPageUi()!.OnConsole( early );
			SetPageConsole( null );
			expect( early ).not.toHaveBeenCalled();
			const bridge = new CSDevConsoleBridge(
				Workers(),
				() => undefined,
				Page().Page,
			);

			expect( early ).toHaveBeenCalledWith( bridge.Console );
			const late = vi.fn();

			GetPageUi()!.OnConsole( late );
			expect( late ).toHaveBeenCalledWith( bridge.Console );
		},
	);

	it( "keeps the history in the page's storage", () => {
		const page = Page();

		page.Stored.set(
			"cse.console.history",
			JSON.stringify( ["stat fps"] ),
		);
		const bridge = new CSDevConsoleBridge(
			Workers(),
			() => undefined,
			page.Page,
		);

		expect( bridge.Console.Manager.History ).toEqual( ["stat fps"] );
		bridge.Console.Submit( "stat unit" );
		expect( JSON.parse( page.Stored.get( "cse.console.history" )! ) )
			.toEqual( ["stat fps", "stat unit"] );
		expect(
			new CSDevConsoleBridge(
				Workers(),
				() => undefined,
				Page( { Storage: null } ).Page,
			).Console.Manager.History,
		).toEqual( [] );
	} );

	it(
		"saves a trace through the dev server, else as a download",
		async () => {
			const page = Page( { Resources: () => [
				{
					Url: "/startup.bin",
					Initiator: "fetch",
					Start: 1,
					Ms: 5,
					TransferBytes: 10,
					DecodedBytes: 20,
				},
				{
					Url: "/worker.js",
					Initiator: "other",
					Start: 2,
					Ms: null,
					TransferBytes: 10,
					DecodedBytes: 20,
				},
				{
					Url: "/future.bin",
					Initiator: "fetch",
					Start: Date.now() + 60000,
					Ms: 5,
					TransferBytes: 0,
					DecodedBytes: 0,
				},
			] } );
			const bridge = new CSDevConsoleBridge(
				Workers(),
				() => undefined,
				page.Page,
			);

			bridge.Console.Submit( "Trace.Start" );
			bridge.Console.Submit( "Trace.Stop" );
			await vi.waitFor(
				() => expect( bridge.Console.Lines.at( -1 )!.Text )
					.toContain( "Saved to C:/Game/Saved/Profiling/t.csetrace" ),
				{ timeout: 8000 },
			);
			const [url, init] = ( page.Page.fetch as ReturnType<
			typeof vi.fn
			> ).mock.calls[0] as [string, RequestInit];

			expect( url )
				.toMatch( /^\/__cse\/trace\?name=Trace-.*\.csetrace$/u );
			const file = DecodeTrace( init.body as Uint8Array );

			expect( file.Title ).toBe( "Coin Hunt" );
			expect( file.Resources ).toEqual( [
				{
					Url: "/startup.bin",
					Initiator: "fetch",
					Start: 1,
					Ms: 5,
					TransferBytes: 10,
					DecodedBytes: 20,
				},
				{
					Url: "/worker.js",
					Initiator: "other",
					Start: 2,
					Ms: null,
					TransferBytes: 10,
					DecodedBytes: 20,
				},
			] );
			expect( file.Threads.map( ( thread ) => thread.Thread ) )
				.toContain( "Main" );
			expect( file.Host ).toBeNull();

			for ( const fetch of [
				vi.fn(
					() => Promise.resolve(
						{ ok: false, text: () => Promise.resolve( "" ) },
					),
				),
				vi.fn( () => Promise.reject( new Error( "no server" ) ) ),
			] ) {
				const offline = Page( { fetch } );
				const other = new CSDevConsoleBridge(
					Workers(),
					() => undefined,
					offline.Page,
					true,
				);

				other.Console.Submit( "Trace.Start" );
				other.Console.Submit( "Trace.Stop" );
				await vi.waitFor(
					() => expect( offline.Page.Download ).toHaveBeenCalled(),
					{ timeout: 8000 },
				);
				await Settle();
				expect( other.Console.Lines.at( -1 )!.Text )
					.toMatch( /Saved to Downloads\/Trace-.*\.csetrace$/u );
			}
		},
		30_000,
	);

	it(
		"saves and collects through the desktop shell, with what DevTools saw",
		async () => {
			const profiler: IDesktopProfiler = {
				SaveTrace: vi.fn(
					( name: string ) => Promise.resolve(
						`D:/Saved/Profiling/${ name }`,
					),
				),
				StartHostTrace: vi.fn( () => Promise.resolve() ),
				StopHostTrace: vi.fn(
					() => Promise.resolve( { Gc: [], Collected: [] } ),
				),
				CollectGarbage: vi.fn( () => Promise.resolve( true ) ),
			};
			const page = Page( { cseDesktop: { Profiler: profiler } } );
			const bridge = new CSDevConsoleBridge(
				Workers(),
				() => undefined,
				page.Page,
			);

			bridge.Console.Submit( "obj gc" );
			bridge.Console.Submit( "Trace.Start" );
			expect( profiler.StartHostTrace ).toHaveBeenCalled();
			bridge.Console.Submit( "Trace.Stop" );
			await vi.waitFor(
				() => expect( profiler.SaveTrace ).toHaveBeenCalled(),
				{ timeout: 8000 },
			);
			const bytes = ( profiler.SaveTrace as ReturnType<
			typeof vi.fn
			> ).mock.calls[0]![1] as Uint8Array;

			expect( DecodeTrace( bytes ).Host )
				.toEqual( { Gc: [], Collected: [] } );
			expect( profiler.CollectGarbage ).toHaveBeenCalled();
			expect( page.Page.fetch ).not.toHaveBeenCalled();
		},
		30_000,
	);

	it( "takes the browser's page as it is", () => {
		const listeners: unknown[] = [];
		const link = { click: vi.fn(), href: "", download: "" };

		vi.stubGlobal( "window", {
			addEventListener: ( ...args: unknown[] ) => listeners.push( args ),
			fetch: vi.fn( () => Promise.resolve( "fetched" ) ),
			localStorage: { getItem: () => null },
		} );
		vi.stubGlobal(
			"document",
			{ title: "Game", createElement: () => link },
		);
		vi.stubGlobal(
			"URL",
			Object.assign(
				URL,
				{ createObjectURL: () => "blob:1", revokeObjectURL: vi.fn() },
			),
		);
		const page = BrowserConsolePage();
		vi.spyOn( performance, "getEntriesByType" ).mockReturnValueOnce( [{
			name: "/asset.bin", initiatorType: "fetch", startTime: 2,
			duration: 4, transferSize: 11, decodedBodySize: 22,
		} as PerformanceResourceTiming, {
			name: "/worker.js", initiatorType: "other", startTime: 3,
			duration: -3, transferSize: 33, decodedBodySize: 44,
		} as PerformanceResourceTiming] );
		expect( page.Resources?.() ).toEqual( [{
			Url: "/asset.bin", Initiator: "fetch",
			Start: performance.timeOrigin + 2,
			Ms: 4, TransferBytes: 11, DecodedBytes: 22,
		}, {
			Url: "/worker.js", Initiator: "other",
			Start: performance.timeOrigin + 3,
			Ms: null, TransferBytes: 33, DecodedBytes: 44,
		}] );

		page.addEventListener( "keydown", () => undefined, true );
		expect( listeners ).toHaveLength( 1 );
		void page.fetch( "/x", {} );
		page.Download( "a.csetrace", new Uint8Array( 1 ) );
		expect( link.download ).toBe( "a.csetrace" );
		expect( link.click ).toHaveBeenCalled();
		expect( page.Title ).toBe( "Game" );
		expect( page.Storage ).not.toBeNull();
		expect( page.cseDesktop ).toBeUndefined();
		vi.stubGlobal( "window", { get localStorage(): Storage {
			throw new Error( "blocked" );
		} } );
		expect( BrowserConsolePage().Storage ).toBeNull();
	} );
} );

describe( "TraceSavePlugin", () => {
	it( "names files safely, into the project's Saved/Profiling", () => {
		expect( TraceFileName( "../../evil name.csetrace" ) )
			.toBe( "evil_name.csetrace" );
		expect( TraceFileName( null ) ).toBe( "Trace.csetrace" );
		expect( ProfilingDirectory( "C:/Game" ) )
			.toBe( join( "C:/Game", "Saved", "Profiling" ) );
	} );

	it( "writes what the page posts and answers with the path", async () => {
		const directory = await mkdtemp( join( tmpdir(), "cse-trace-" ) );

		try {
			const response = {
				statusCode: 0,
				setHeader: vi.fn(),
				end: vi.fn(),
			};
			const request = Object.assign( ( async function* body() {
				yield new Uint8Array( [1, 2] );
				yield new Uint8Array( [3] );
			} )(), { url: `${ TraceSaveRoute }?name=Run.csetrace` } );

			await SaveTrace( request, response, directory );
			const path = join(
				directory,
				"Saved",
				"Profiling",
				"Run.csetrace",
			);

			expect( response.statusCode ).toBe( 200 );
			expect( response.end ).toHaveBeenCalledWith( path );
			expect( [...await readFile( path )] ).toEqual( [1, 2, 3] );
			const empty = Object.assign(
				( async function* body() {
				} )(),
				{ url: undefined },
			);

			await SaveTrace( empty, response, directory );
			expect( response.end )
				.toHaveBeenLastCalledWith(
					join( directory, "Saved", "Profiling", "Trace.csetrace" ),
				);
		}
		finally {
			await rm( directory, { recursive: true, force: true } );
		}
	} );

	it(
		"takes posts on its route in vite dev, and says what went wrong",
		async () => {
			let handler!: (
				request: unknown,
				response: {
					statusCode: number;
					end: ( text?: string ) => void;
				},
			) => void;
			const plugin = TraceSavePlugin( "Z:/nowhere\u0000" );

			( plugin.configureServer as ( server: unknown ) => void )( {
				middlewares: { use: ( route: string, use: typeof handler ) => {
					expect( route ).toBe( TraceSaveRoute );
					handler = use;
				} },
			} );
			// the preview server takes the same route
			let previewed: unknown = null;

			( plugin.configurePreviewServer as ( server: unknown ) => void )( {
				middlewares: { use: ( route: string, use: unknown ) => {
					previewed = route === TraceSaveRoute ? use : null;
				} },
			} );
			expect( previewed ).toBe( handler );
			const get = { statusCode: 0, end: vi.fn() };

			handler( { method: "GET" }, get );
			expect( get.statusCode ).toBe( 405 );
			const post = { statusCode: 0, end: vi.fn(), setHeader: vi.fn() };

			handler(
				Object.assign(
					( async function* body() {
					} )(),
					{ method: "POST", url: "/x" },
				),
				post,
			);
			await vi.waitFor( () => expect( post.statusCode ).toBe( 500 ) );
			expect( post.end ).toHaveBeenCalledWith( expect.any( String ) );
		},
	);
} );
