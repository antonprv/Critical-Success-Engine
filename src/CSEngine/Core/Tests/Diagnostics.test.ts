// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as DiagnosticsAgentExports from "../Source/Engine/Diagnostics/DiagnosticsAgent";
import * as DiagnosticsHubExports from "../Source/Engine/Diagnostics/DiagnosticsHub";
import * as ManagedTraceExports from "../Source/Engine/Diagnostics/ManagedTrace";
import * as TraceRecorderExports from "../Source/Engine/Diagnostics/Trace";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	AttachDiagnostics, CSDiagnosticsAgent, DiagnosticsInit, type IMessageScope,
} from "../Source/Engine/Diagnostics/DiagnosticsAgent";
import { CSDiagnosticsHub } from "../Source/Engine/Diagnostics/DiagnosticsHub";
import { PerfSamples } from "../Source/Engine/Diagnostics/PerfProbe";
import * as ConsoleApi from "../Source/Engine/Diagnostics/Console/DevConsole";
import * as TraceApi from "../Source/Engine/Diagnostics/Trace";
import * as LogApi from "../Source/Logging/LogType";
import {
	Trace,
	ETraceKind,
	TraceStride,
} from "../Source/Engine/Diagnostics/Trace";

it( "exports canonical diagnostics enums with stable values", () => {
	expect( TraceApi ).toHaveProperty( "ETraceKind", {
		Span: 0, Wait: 1, Frame: 2, Counter: 3, Mark: 4, Error: 5,
		0: "Span", 1: "Wait", 2: "Frame", 3: "Counter", 4: "Mark", 5: "Error",
	} );
	expect( ConsoleApi ).toHaveProperty( "EConsoleMode", {
		Closed: "closed", Typing: "typing", Open: "open",
	} );
	expect( LogApi ).toHaveProperty( "ELogType.Warning", 2 );
	expect( LogApi ).toHaveProperty( ["ELogType", "2"], "Warning" );
	for ( const [api, current, legacy] of [
		[TraceApi, "ETraceKind", "TraceKind"],
		[ConsoleApi, "EConsoleMode", "ConsoleMode"],
		[LogApi, "ELogType", "LogType"],
	] as const ) {
		expect( Reflect.get( api, current ) )
			.toBe( Reflect.get( api, legacy ) );
	}
} );

/** A worker stand-in: what the hub posts reaches an agent attached to it. */
function FakeWorker(): {
	postMessage( message: unknown, transfer: Transferable[] ): void;
	Scope: IMessageScope;
} {
	const listeners: ( ( event: MessageEvent ) => void )[] = [];

	return {
		postMessage: ( message ) => {
			for ( const listener of listeners ) {
				listener( { data: message } as MessageEvent );
			}
		},
		Scope: {
			addEventListener: ( _, listener ) => listeners.push( listener ),
		},
	};
}

/** Lets the ports deliver. */
const Flush = () => new Promise( ( resolve ) => setTimeout( resolve, 5 ) );

describe( "the diagnostics link", () => {
	afterEach( () => {
		vi.useRealTimers();
		Trace.Stop();
		Trace.Thread = "Main";
	} );

	it( "takes its port from the page's message and ignores others", () => {
		const worker = FakeWorker();
		const agent = AttachDiagnostics( "Render", {}, worker.Scope );
		const connect = vi.spyOn( agent, "Connect" );

		worker.postMessage( { type: "init" }, [] );
		worker.postMessage( null, [] );
		worker.postMessage( { type: DiagnosticsInit }, [] );
		expect( connect ).not.toHaveBeenCalled();
		new CSDiagnosticsHub().Attach( worker );
		expect( connect ).toHaveBeenCalledTimes( 1 );
		expect( Trace.Thread ).toBe( "Render" );
	} );

	it(
		"sends stat summaries while they are on, and keeps the newest",
		async () => {
			const worker = FakeWorker();
			const perf = new PerfSamples();
			let now = 0;
			const hub = new CSDiagnosticsHub( () => now );

			AttachDiagnostics(
				"Render",
				{
					Perf: perf,
					Gauges: () => ( { Draws: 3 } ),
					StatsEveryMs: 10,
				},
				worker.Scope,
			);
			hub.Attach( worker );
			expect( hub.Threads ).toBe( 1 );
			perf.Add( "frame", 99 ); // before the overlay: not its
			hub.SetStats( true );
			await Flush();
			perf.Add( "frame", 2 );
			now = 7;
			await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
			const stats = hub.Stats.get( "Render" )!;

			expect( stats.Summary["frame"] )
				.toEqual( { Average: 2, Max: 2, Last: 2, Count: 1 } );
			expect( stats.Gauges["Draws"] ).toBe( 3 );
			expect( stats.At ).toBe( 7 );
			hub.SetStats( false );
			expect( hub.Stats.size ).toBe( 0 );
			await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
			expect( hub.Stats.size ).toBe( 0 );
		},
	);

	it(
		"turns stats on for a thread linked later, and drops a late summary",
		async () => {
			const hub = new CSDiagnosticsHub();
			const agent = new CSDiagnosticsAgent( "Ui", { StatsEveryMs: 5 } );

			hub.SetStats( true );
			hub.AttachAgent( agent );
			await new Promise( ( resolve ) => setTimeout( resolve, 30 ) );
			expect( hub.Stats.get( "Ui" )?.Summary ).toEqual( {} );
			hub.SetStats( false );
			// a summary already on its way when the overlays went off
			( hub as unknown as {
				ReceiveInternal( message: unknown ): void;
			} ).ReceiveInternal( {
				Op: "stats", Thread: "Ui", Summary: {}, Gauges: {},
			} );
			expect( hub.Stats.size ).toBe( 0 );
		},
	);

	it(
		"records on every thread at once and gathers the traces with their "
			+ "gauges",
		async () => {
			const hub = new CSDiagnosticsHub();
			const agent = new CSDiagnosticsAgent(
				"GameLogic",
				{ Gauges: () => ( { Entities: 5 } ) },
			);

			hub.AttachAgent( agent );
			hub.StartTrace( 5 );
			await Flush();
			expect( Trace.Recording ).toBe( true );
			Trace.Span( "logic", 1, 2 );
			await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
			const [trace] = await hub.StopTrace();

			expect( trace!.Thread ).toBe( "GameLogic" );
			// (Node has no location: no script)
			expect( trace!.Script ).toBe( "" );
			const kinds = new Set<number>();
			const names = new Set<string>();

			for ( let i = 0; i < trace!.Events.length; i += TraceStride ) {
				kinds.add( trace!.Events[i]! );
				names.add( trace!.Names[trace!.Events[i + 1]!]! );
			}
			expect( kinds )
				.toEqual( new Set( [ETraceKind.Counter, ETraceKind.Span] ) );
			expect( names.has( "Entities" ) ).toBe( true );
			expect( names.has( "logic" ) ).toBe( true );
			// the JS heap where the runtime tells it (Node: not)
			expect( agent.Gauges() ).toEqual( { Entities: 5 } );
		},
	);

	it( "gives up on threads that don't answer in time", async () => {
		const hub = new CSDiagnosticsHub();

		hub.Attach( FakeWorker() ); // nobody listens there
		hub.StartTrace();
		expect( await hub.StopTrace( 30 ) ).toEqual( [] );
		expect( await hub.Memory( 30 ) ).toEqual( [] );
	} );

	it(
		"asks every thread for memory and passes console variables on",
		async () => {
			const hub = new CSDiagnosticsHub();
			const set = vi.fn();
			const agent = new CSDiagnosticsAgent( "Render", { Set: set } );

			hub.AttachAgent( agent );
			hub.AttachAgent( new CSDiagnosticsAgent( "Audio" ) );
			hub.Set( "t.MaxFPS", "120" );
			await Flush();
			expect( set ).toHaveBeenCalledWith( "t.MaxFPS", "120" );
			const memory = await hub.Memory();

			expect( memory.map( ( thread ) => thread.Thread ).sort() )
				.toEqual( ["Audio", "Render"] );
		},
	);

	it( "reports the JS heap where Chromium tells it", () => {
		const performance = globalThis.performance as unknown as {
			memory?: object;
		};

		performance.memory = { usedJSHeapSize: 10, totalJSHeapSize: 20 };
		try {
			expect( new CSDiagnosticsAgent( "Main" ).Gauges() ).toEqual( {
				"Memory.JsHeapUsed": 10, "Memory.JsHeapTotal": 20,
			} );
		}
		finally {
			delete performance.memory;
		}
	} );

	it(
		"says which script the thread runs (what DevTools names it by)",
		async () => {
			const scope = globalThis as unknown as {
				location?: { href: string; };
			};
			const hub = new CSDiagnosticsHub();

			scope.location = { href: "http://x/assets/1a2b.js" };
			try {
				hub.AttachAgent( new CSDiagnosticsAgent( "Render" ) );
				hub.StartTrace();
				await Flush();
				expect( ( await hub.StopTrace() )[0]!.Script )
					.toBe( "http://x/assets/1a2b.js" );
			}
			finally {
				delete scope.location;
			}
		},
	);

	it(
		"posts nothing before it has a port, and stops a recording never "
			+ "started",
		() => {
			const agent = new CSDiagnosticsAgent( "Sdf" );

			expect( () => agent.Handle( { Op: "memory" } ) ).not.toThrow();
			expect( () => agent.Handle( { Op: "trace-stop" } ) ).not.toThrow();
		},
	);

	it( "attaches to the worker's own scope by default", () => {
		const scope = globalThis as unknown as { self?: IMessageScope; };
		const listener = vi.fn();

		scope.self = { addEventListener: listener };
		try {
			AttachDiagnostics( "Physics" );
			expect( listener )
				.toHaveBeenCalledWith( "message", expect.any( Function ) );
		}
		finally {
			delete scope.self;
		}
	} );
} );

it( "keeps the legacy diagnostics exports on the same constructors", () => {
	expect( DiagnosticsAgentExports.DiagnosticsAgent )
		.toBe( DiagnosticsAgentExports.CSDiagnosticsAgent );
	expect( DiagnosticsHubExports.DiagnosticsHub )
		.toBe( DiagnosticsHubExports.CSDiagnosticsHub );
	expect( ManagedTraceExports.ManagedTrace )
		.toBe( ManagedTraceExports.CSManagedTrace );
	expect( TraceRecorderExports.TraceRecorder )
		.toBe( TraceRecorderExports.CSTraceRecorder );
} );
