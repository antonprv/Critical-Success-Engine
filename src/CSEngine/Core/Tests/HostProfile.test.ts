// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtemp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	CollectedSites, EngineThread, GcCategories, GcEvents, HostProfile,
	SyncFunction, SyncPoint,
} from "../Perf/HostProfile.mjs";

const Meta = ( tid: number, name: string ) => ( {
	ph: "M",
	pid: 1,
	tid,
	name: "thread_name",
	args: { name },
} );
const Script = ( tid: number, url: string ) => ( {
	ph: "X",
	pid: 1,
	tid,
	name: "EvaluateScript",
	ts: 1,
	dur: 1,
	args: { data: { url } },
} );

describe( "the host's profile of a desktop page", () => {
	it( "names Chromium's threads as the engine does", () => {
		expect( EngineThread( "Renderer CrRendererMain" ) ).toBe( "Main" );
		expect(
			EngineThread(
				"http://127.0.0.1:9/assets/RenderWorker-1a2b3c4d.js",
			),
		).toBe( "Render" );
		expect( EngineThread( "GameLogicWorker" ) ).toBe( "GameLogic" );
		expect( EngineThread( "Compositor" ) ).toBe( "Compositor" );
		// a hardened build's worker: its script's hash, which the profiler maps
		// to the thread
		expect( EngineThread( "http://127.0.0.1:4398/assets/JdCIIVKo.js" ) )
			.toBe( "JdCIIVKo" );
		expect( EngineThread( "assets/JdCIIVKo.mjs" ) ).toBe( "JdCIIVKo" );
	} );

	it(
		"puts every thread's collections on the epoch through the page's sync "
			+ "call",
		() => {
			const events = [
				Meta( 1, "CrRendererMain" ),
				Meta( 2, "DedicatedWorker thread" ),
				Script( 2, "/assets/PhysicsWorker-abcdef12.js" ),
				{
					ph: "X",
					pid: 1,
					tid: 1,
					name: "FunctionCall",
					ts: 1000,
					dur: 5,
					args: { data: { functionName: SyncFunction } },
				},
				{
					ph: "X",
					pid: 1,
					tid: 2,
					name: "MajorGC",
					ts: 9000,
					dur: 2500,
					args: { usedHeapSizeBefore: 9, usedHeapSizeAfter: 4 },
				},
				{
					ph: "X",
					pid: 1,
					tid: 1,
					name: "MinorGC",
					ts: 3000,
					dur: 1500,
					args: {},
				},
				// V8's own events are left out when the timeline's are there
				{
					ph: "X",
					pid: 1,
					tid: 1,
					name: "V8.GCScavenger",
					ts: 3000,
					dur: 1400,
				},
				{ ph: "X", pid: 1, tid: 7, name: "MinorGC", ts: 4000 },
			];

			expect( SyncPoint( events ) ).toBe( 1000 );
			expect( GcEvents( events, 1000, 50_000 ) ).toEqual( [
				{
					Thread: "Main",
					Start: 50_002,
					Ms: 1.5,
					Kind: "Minor",
					HeapBefore: 0,
					HeapAfter: 0,
				},
				{
					Thread: "1:7",
					Start: 50_003,
					Ms: 0,
					Kind: "Minor",
					HeapBefore: 0,
					HeapAfter: 0,
				},
				{
					Thread: "Physics",
					Start: 50_008,
					Ms: 2.5,
					Kind: "Major",
					HeapBefore: 9,
					HeapAfter: 4,
				},
			] );
			expect( SyncPoint( [] ) ).toBeNull();
			// a trace with V8's events only
			expect(
				GcEvents(
					[
						{
							ph: "X",
							pid: 1,
							tid: 1,
							name: "V8.GCCompactor",
							ts: 2000,
							dur: 1000,
						},
						{ ph: "B", name: "V8.GCScavenger" },
					],
					0,
					0,
				),
			)
				.toEqual(
					[
						{
							Thread: "1:1",
							Start: 2,
							Ms: 1,
							Kind: "Major",
							HeapBefore: 0,
							HeapAfter: 0,
						},
					],
				);
			expect( GcCategories ).toContain( "v8" );
		},
	);

	it( "sums what was allocated where, most first", () => {
		const frame = (
			functionName: string,
			url: string,
			lineNumber: number,
		) => ( { functionName, url, lineNumber } );
		const profile = {
			head: {
				id: 1, selfSize: 0, callFrame: frame( "(root)", "", 0 ),
				children: [
					{
						id: 2,
						selfSize: 300,
						callFrame: frame(
							"Tick",
							"/assets/RenderWorker-1a2b3c4d.js",
							9,
						),
						children: [],
					},
					{
						id: 3,
						selfSize: 100,
						callFrame: frame( "", "", 0 ),
						children: [
							{
								id: 4,
								selfSize: 200,
								callFrame: frame(
									"Tick",
									"/assets/RenderWorker-1a2b3c4d.js",
									9,
								),
							},
						],
					},
				],
			},
			samples: [{ nodeId: 2 }, { nodeId: 2 }, { nodeId: 4 }],
		};

		expect( CollectedSites( profile, "Render" ) ).toEqual( [
			{
				Thread: "Render",
				Site: "Tick RenderWorker-1a2b3c4d.js:10:1",
				Bytes: 500,
				Count: 3,
			},
			{
				Thread: "Render",
				Site: "(anonymous) (native):1:1",
				Bytes: 100,
				Count: 0,
			},
		] );
		expect(
			CollectedSites(
				{ head: { id: 1, selfSize: 0, callFrame: frame( "", "", 0 ) } },
				"Main",
				1,
			),
		).toEqual( [] );
	} );

	it(
		"records through Electron's tracing and the page's debugger, workers "
			+ "included",
		async () => {
			const folder = await mkdtemp( join( tmpdir(), "cse-host-" ) );
			const tracePath = join( folder, "trace.json" );
			const listeners: ( (
				event: unknown,
				method: string,
				params: Record<string, unknown>,
			) => void )[] = [];
			let attached = false;
			const commands: [string, unknown][] = [];
			const debuggerStub = {
				isAttached: () => attached,
				attach: vi.fn( () => {
					attached = true;
				} ),
				on: ( _: string, listener: typeof listeners[number] ) => (
					listeners.push( listener )
				),
				sendCommand: vi.fn(
					async (
						method: string,
						_params?: unknown,
						session?: string,
					) => {
						commands.push( [method, session] );
						if ( method === "HeapProfiler.stopSampling" ) {
							if ( session === "gone" ) {
								throw new Error( "no such session" );
							}
							return {
								profile: {
									head: {
										id: 1,
										selfSize: 64,
										callFrame: {
											functionName: "Run",
											url: "",
											lineNumber: 0,
										},
									},
								},
							};
						}
						return {};
					},
				),
			};
			const tracing = {
				startRecording: vi.fn( async () => undefined ),
				stopRecording: vi.fn( async () => tracePath ),
			};
			const host = new HostProfile( { debugger: debuggerStub }, tracing );
			const emit = (
				method: string,
				params: Record<string, unknown>,
			) => (
				listeners.forEach(
					( listener ) => listener( {}, method, params ),
				)
			);

			emit(
				"Target.attachedToTarget",
				{
					sessionId: "w1",
					targetInfo: {
						type: "worker",
						url: "/assets/RenderWorker-1a2b3c4d.js",
					},
				},
			);
			emit(
				"Target.attachedToTarget",
				{ sessionId: "frame", targetInfo: { type: "iframe", url: "" } },
			);
			await host.Start();
			expect( tracing.startRecording )
				.toHaveBeenCalledWith(
					{
						included_categories: GcCategories,
						excluded_categories: ["*"],
					},
				);
			expect( debuggerStub.attach ).toHaveBeenCalledWith( "1.3" );
			await host.Attach();
			expect( debuggerStub.attach ).toHaveBeenCalledTimes( 1 );
			// a worker started while recording is sampled at once
			emit(
				"Target.attachedToTarget",
				{
					sessionId: "gone",
					targetInfo: {
						type: "worker",
						url: "/assets/SdfWorker-1a2b3c4d.js",
					},
				},
			);
			emit(
				"Target.attachedToTarget",
				{
					sessionId: "w2",
					targetInfo: {
						type: "worker",
						url: "/assets/UiWorker-1a2b3c4d.js",
					},
				},
			);
			emit( "Target.detachedFromTarget", { sessionId: "w2" } );
			await vi.waitFor(
				() => expect( commands )
					.toContainEqual( ["HeapProfiler.startSampling", "gone"] ),
			);
			expect( commands )
				.toContainEqual( ["HeapProfiler.startSampling", "w1"] );
			await writeFile( tracePath, JSON.stringify( { traceEvents: [
				{
					ph: "X",
					pid: 1,
					tid: 1,
					name: "FunctionCall",
					ts: 500,
					dur: 1,
					args: { data: { functionName: SyncFunction } },
				},
				{
					ph: "X",
					pid: 1,
					tid: 1,
					name: "MinorGC",
					ts: 1500,
					dur: 1000,
				},
			] } ) );
			const result = await host.Stop( 10_000, 9_000 );

			expect( result.Clock ).toEqual( { TraceUs: 500, EpochMs: 10_000 } );

			expect( result.Gc )
				.toEqual(
					[
						{
							Thread: "1:1",
							Start: 10_001,
							Ms: 1,
							Kind: "Minor",
							HeapBefore: 0,
							HeapAfter: 0,
						},
					],
				);
			expect(
				result.Collected.map(
					( site: { Thread: string; } ) => site.Thread,
				),
			).toEqual( ["Main", "Render"] );
			expect( existsSync( tracePath ) ).toBe( false );
			// no sync call: the trace's first event is the recording's start
			await writeFile(
				tracePath,
				JSON.stringify(
					{
						traceEvents: [
							{
								ph: "X",
								pid: 1,
								tid: 1,
								name: "MinorGC",
								ts: 2000,
								dur: 0,
							},
						],
					},
				),
			);
			const withoutMarker = await host.Stop( 0, 9_000 );
			expect( withoutMarker.Gc[0]!.Start ).toBe( 9_000 );
			expect( withoutMarker.Clock ).toBeUndefined();
			await writeFile( tracePath, JSON.stringify( { traceEvents: [{
				ph: "X", pid: 1, tid: 1, name: "FunctionCall", ts: 500,
				dur: 1, args: { data: { functionName: SyncFunction } },
			}] } ) );
			expect( ( await host.Stop( 0, 9_000 ) ).Clock ).toBeUndefined();
			// without the heap sampler: the collections only
			const timing = new HostProfile(
				{ debugger: debuggerStub },
				tracing,
				false,
			);
			const before = commands.length;

			emit(
				"Target.attachedToTarget",
				{
					sessionId: "w3",
					targetInfo: {
						type: "worker",
						url: "/assets/AudioWorker-1a2b3c4d.js",
					},
				},
			);
			await timing.Start();
			emit(
				"Target.attachedToTarget",
				{
					sessionId: "w4",
					targetInfo: {
						type: "worker",
						url: "/assets/UiWorker-1a2b3c4d.js",
					},
				},
			);
			await writeFile( tracePath, JSON.stringify( { traceEvents: [] } ) );
			expect( ( await timing.Stop( 0, 0 ) ).Collected ).toEqual( [] );
			expect(
				commands.slice( before )
					.some(
						( [method] ) => method.startsWith( "HeapProfiler" ),
					),
			).toBe( false );
			expect( await host.CollectGarbage() ).toBe( true );
			expect(
				commands.filter(
					( [method] ) => method === "HeapProfiler.collectGarbage",
				).map( ( [, session] ) => session ),
			)
				.toEqual( [undefined, "w1", "gone", "w3", "w4"] );
			debuggerStub.sendCommand.mockRejectedValue(
				new Error( "detached" ),
			);
			expect( await host.CollectGarbage() ).toBe( true );
		},
	);
} );
