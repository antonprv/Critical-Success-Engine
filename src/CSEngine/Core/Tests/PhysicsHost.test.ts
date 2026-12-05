// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	HostPhysics, ReportPhysicsStats, StartPhysicsHost, WebPort,
	type HostMessage, type MainPort,
	type ParentPort,
} from "../Source/Workers/PhysicsHost";
import {
	DesktopPhysics,
} from "../Source/Workers/OrchestratorUtils/DesktopPhysics";
import type {
	IPhysicsBridgeExports,
} from "../Source/Workers/Physics/PhysicsBridgeContract";

/**
 * An Electron MessagePortMain stand-in: what it posted, and a way to send to
 * it.
 */
function FakeMainPort(): MainPort
	& { Posted: unknown[]; Send( data: unknown ): void; Started: number; } {
	const listeners: ( ( event: { data: unknown; } ) => void )[] = [];
	const port = {
		Posted: [] as unknown[],
		Started: 0,
		on: (
			_: "message",
			listener: ( event: { data: unknown; } ) => void,
		) => {
			listeners.push( listener );
		},
		postMessage: ( message: unknown ) => {
			port.Posted.push( message );
		},
		start: () => {
			port.Started++;
		},
		close: vi.fn(),
		Send: ( data: unknown ) => listeners.forEach(
			( listener ) => listener( { data } ),
		),
	};

	return port;
}

describe( "the physics host (the desktop's utility process)", () => {
	afterEach( () => {
		vi.resetModules();
		vi.unstubAllGlobals();
		vi.doUnmock( "../Source/Workers/PhysicsHost" );
		vi.doUnmock( "../Source/Workers/PhysicsWorker" );
	} );

	it(
		"a MessagePortMain looks like the web's MessagePort to the worker",
		() => {
			const main = FakeMainPort();
			const port = WebPort( main );
			const got: unknown[] = [];

			main.Send( "before a listener" ); // nobody listens yet: dropped
			port.onmessage = ( event ) => got.push( event.data );
			expect( port.onmessage ).not.toBeNull();
			expect( main.Started ).toBe( 1 );
			main.Send( { state: 0 } );
			port.postMessage( { commands: [] }, [] );
			port.start();
			port.close();
			expect( got ).toEqual( [ { state: 0 } ] );
			expect( main.Posted ).toEqual( [ { commands: [] } ] );
			expect( main.Started ).toBe( 2 );
			expect( main.close ).toHaveBeenCalled();
		},
	);

	it(
		"looks like a worker to PhysicsWorker.ts: its message listeners get "
			+ "the parent's messages with the ports put back, the bridge is "
			+ "the "
			+ "native library",
		async () => {
			const scope: Record<string, unknown> = {};

			vi.stubGlobal( "self", undefined );
			const bridge = {} as IPhysicsBridgeExports;
			const load = vi.fn( () => bridge );
			const deliver = HostPhysics(
				"C:/game/physics-native/PhysicsBridge.dll",
				load,
			);
			const global = globalThis as unknown as Record<string, unknown>;

			Object.assign( scope, global );
			expect( global["self"] ).toBe( globalThis );
			expect( global["location"] ).toBeDefined();
			const got: unknown[] = [];

			( global["addEventListener"] as (
				type: string,
				listener: ( event: { data: unknown; } ) => void,
			) => void )(
				"message",
				( event ) => got.push( event.data ),
			);
			// other events: nothing to do with them here
			( global["addEventListener"] as (
				type: string,
				listener: () => void,
			) => void )( "beforeunload", () => undefined );
			( global["postMessage"] as () => void )();
			expect(
				await ( global["__cseNativePhysics"] as () => Promise<
					unknown
				> )(),
			).toBe( bridge );
			expect( load )
				.toHaveBeenCalledWith(
					"C:/game/physics-native/PhysicsBridge.dll",
				);

			const port = FakeMainPort();

			deliver(
				{
					message: { type: 0, fixedTimestepMs: 16 },
					ports: ["gameLogicPort"],
				},
				[port],
			);
			expect( got ).toHaveLength( 1 );
			const message = got[0] as {
				type: number;
				gameLogicPort: MessagePort;
			};

			expect( message.type ).toBe( 0 );
			message.gameLogicPort.postMessage( "to logic" );
			expect( port.Posted ).toEqual( ["to logic"] );
			delete global["__cseNativePhysics"];
			delete global["addEventListener"];
		},
	);

	it(
		"starts: what the parent sends while the worker loads waits, then all "
			+ "goes in order",
		async () => {
			let receive!: (
				event: { data: HostMessage; ports: MainPort[]; },
			) => void;
			const parent: ParentPort = { on: ( _, listener ) => {
				receive = listener;
			} };
			const delivered: unknown[] = [];
			const host = vi.fn( () => ( data: HostMessage ) => {
				delivered.push( data.message );
			} );
			let loaded!: () => void;
			const started = StartPhysicsHost(
				parent,
				"lib",
				() => new Promise<void>( ( resolve ) => {
					loaded = resolve;
				} ),
				host,
			);

			receive( { data: { message: { n: 1 }, ports: [] }, ports: [] } );
			expect( delivered ).toEqual( [] );
			loaded();
			await started;
			receive( { data: { message: { n: 2 }, ports: [] }, ports: [] } );
			expect( delivered ).toEqual( [ { n: 1 }, { n: 2 } ] );
			expect( host ).toHaveBeenCalledWith( "lib" );
		},
	);

	it(
		"reports the step times every 2 s for the shell's log (nothing without "
			+ "steps)",
		() => {
			vi.useFakeTimers();
			const take = vi.fn()
				.mockReturnValueOnce( {} )
				.mockReturnValueOnce(
					{ physics: [ 3, 1, 2, 4 ], bodies: [ 10, 12 ] },
				)
				.mockReturnValueOnce( { physics: [5] } );
			const lines: string[] = [];
			const timer = ReportPhysicsStats(
				take,
				( line ) => lines.push( line ),
			);

			vi.advanceTimersByTime( 6000 );
			clearInterval( timer );
			vi.useRealTimers();
			expect( lines ).toEqual( [
				"stats steps 4 ms p50 3.00 p99 4.00 max 4.00 bodies 12",
				"stats steps 1 ms p50 5.00 p99 5.00 max 5.00 bodies 0",
			] );
		},
	);

	it(
		"sends a physics line to the parent without a Play credential",
		async () => {
			const postMessage = vi.fn();
			const token = "ab".repeat( 32 );

			vi.doMock(
				"../Source/Workers/PhysicsHost",
				() => ( {
					StartPhysicsHost: vi.fn( async () => undefined ),
				} ),
			);
			vi.stubGlobal(
				"process",
				{
					...process,
					parentPort: { on: vi.fn(), postMessage },
					argv: [ "electron", "host.mjs", "C:/lib.dll" ],
					env: {
						...process.env,
						CSE_PHYSICS_LOG_SESSION: token,
					},
				},
			);
			await import( "../Source/Workers/PhysicsHostMain" );
			const { CSLogger } = await import( "../Source/Logging/Logger" );

			CSLogger.LogWarning( "native step" );
			expect( postMessage ).toHaveBeenCalledTimes( 1 );
			const payload = postMessage.mock.calls[0]![0] as {
				csePhysicsLog: {
					Category: string;
					Message: string;
					Session?: string;
				};
			};

			expect( payload.csePhysicsLog.Category ).toBe( "Physics" );
			expect( payload.csePhysicsLog.Message )
				.toContain( "native step" );
			expect( payload.csePhysicsLog.Session ).toBeUndefined();
			expect( JSON.stringify( payload ) ).not.toContain( token );
		},
	);

	it( "the entry with --stats: the step times go to stderr", async () => {
		const start = vi.fn( async () => undefined );
		const report = vi.fn();

		vi.doMock(
			"../Source/Workers/PhysicsHost",
			() => ( { StartPhysicsHost: start, ReportPhysicsStats: report } ),
		);
		vi.stubGlobal(
			"process",
			{
				...process,
				parentPort: {},
				argv: [ "electron", "host.mjs", "--stats", "C:/lib.dll" ],
			},
		);
		vi.stubGlobal( "__csePerf", { Take: () => ( { physics: [1] } ) } );
		await import( "../Source/Workers/PhysicsHostMain" );
		const [ take, write ] = report.mock.calls[0]! as [
			() => unknown,
			( line: string ) => void,
		];
		const error = vi.spyOn( console, "error" )
			.mockImplementation( () => undefined );

		expect( take() ).toEqual( { physics: [1] } );
		write( "stats" );
		expect( error ).toHaveBeenCalledWith( "stats" );
	} );

	it(
		"the entry: Electron's parent port, the library from its arguments",
		async () => {
			const start = vi.fn(
				async (
					_parent: unknown,
					_library: string,
					worker: () => Promise<unknown>,
				) => {
					await worker();
				},
			);
			const parentPort = { on: vi.fn() };

			vi.doMock(
				"../Source/Workers/PhysicsHost",
				() => ( { StartPhysicsHost: start } ),
			);
			vi.doMock( "../Source/Workers/PhysicsWorker", () => ( {} ) );
			vi.stubGlobal(
				"process",
				{
					...process,
					parentPort,
					argv: [ "electron", "host.mjs", "C:/lib.dll" ],
				},
			);
			await import( "../Source/Workers/PhysicsHostMain" );
			expect( start )
				.toHaveBeenCalledWith(
					parentPort,
					"C:/lib.dll",
					expect.any( Function ),
				);
		},
	);
} );

describe( "the page's physics on the desktop", () => {
	it(
		"with the native library: a stand-in worker posting to the preload, "
			+ "the ports transferred and named; else none",
		() => {
			expect( DesktopPhysics( { postMessage: vi.fn() } ) ).toBeNull();
			expect( DesktopPhysics( { postMessage: vi.fn(), cseDesktop: {} } ) )
				.toBeNull();
			const postMessage = vi.fn();
			const worker = DesktopPhysics(
				{ postMessage, cseDesktop: { NativePhysics: true } },
			)!;
			const channel = new MessageChannel();

			worker.postMessage(
				{ type: 0, gameLogicPort: channel.port1, fixedTimestepMs: 16 },
			);
			expect( postMessage ).toHaveBeenLastCalledWith(
				{
					cseDesktopPhysics: {
						message: { type: 0, fixedTimestepMs: 16 },
						ports: ["gameLogicPort"],
					},
				},
				"*",
				[channel.port1],
			);
			worker.postMessage( { type: 1, running: false } );
			expect( postMessage ).toHaveBeenLastCalledWith(
				{
					cseDesktopPhysics: {
						message: { type: 1, running: false },
						ports: [],
					},
				},
				"*",
				[],
			);
			worker.terminate();
			expect( postMessage )
				.toHaveBeenLastCalledWith(
					{ cseDesktopPhysics: null },
					"*",
					[],
				);
			channel.port1.close();
			channel.port2.close();
		},
	);

	it( "by default it asks the page itself", () => {
		vi.stubGlobal(
			"window",
			{ postMessage: vi.fn(), cseDesktop: { NativePhysics: true } },
		);
		expect( DesktopPhysics() ).not.toBeNull();
		vi.stubGlobal( "window", { postMessage: vi.fn() } );
		expect( DesktopPhysics() ).toBeNull();
		vi.unstubAllGlobals();
	} );
} );
