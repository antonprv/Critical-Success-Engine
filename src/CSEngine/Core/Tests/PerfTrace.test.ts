// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	DescribeTasks, LongTasks, ParseTraceEvents, ScriptName, ThreadNames,
} from "../Perf/Trace.mjs";

/**
 * A small Chromium trace: a render worker with a long frame, a physics worker,
 * the GPU process.
 */
function Trace(): object[] {
	const meta = (
		pid: number,
		tid: number,
		name: string,
		value: string,
	) => ( {
		ph: "M", pid, tid, name, args: { name: value },
	} );
	const span = (
		tid: number, name: string, ts: number, dur: number, data?: object,
	) => ( {
		ph: "X",
		pid: tid === 9 ? 2 : 1,
		tid,
		name,
		ts,
		dur,
		args: data ? { data } : {},
	} );

	return [
		meta( 1, 0, "process_name", "Renderer" ),
		meta( 2, 0, "process_name", "GPU Process" ),
		meta( 1, 5, "thread_name", "DedicatedWorker thread" ),
		meta( 1, 6, "thread_name", "DedicatedWorker thread" ),
		meta( 2, 9, "thread_name", "CrGpuMain" ),
		span(
			5,
			"EvaluateScript",
			1_000,
			10,
			{ url: "http://x/assets/RenderWorker-AbC123.js" },
		),
		span(
			6,
			"EvaluateScript",
			1_000,
			10,
			{ url: "http://x/assets/PhysicsWorker-zz99yy.js?v=1" },
		),
		// the render worker's long frame: a GC and a script call inside
		span( 5, "RunTask", 2_000, 40_000 ),
		span(
			5,
			"FunctionCall",
			2_100,
			25_000,
			{
				functionName: "Draw",
				url: "http://x/assets/RenderWorker-AbC123.js",
				lineNumber: 7,
			},
		),
		span( 5, "MajorGC", 30_000, 9_000 ),
		span( 5, "FunctionCall", 40_000, 1_000, { url: "http://x/a.js" } ),
		// a short task: not a hitch
		span( 5, "RunTask", 50_000, 1_000 ),
		// the physics worker: long, nothing traced inside
		span( 6, "ThreadControllerImpl::RunTask", 3_000, 12_000 ),
		// the GPU process: a shader compile
		span( 9, "RunTask", 4_000, 20_000 ),
		span( 9, "GLES2DecoderImpl::DoCompileShader", 4_500, 18_000 ),
		// an event that ends after its task is not inside it
		span( 9, "Late", 23_000, 5_000 ),
		{ ph: "X", pid: 1, tid: 5, name: "NoDuration", ts: 2_500 },
	];
}

describe( "perf trace (the hitch trace's arithmetic)", () => {
	it( "names a script without its folder, hash and query", () => {
		expect( [
			ScriptName( "http://x/assets/RenderWorker-AbC123.js" ),
			ScriptName( "PhysicsWorker-zz99yy.mjs?v=1#a" ),
			ScriptName( "plain.js" ),
			// a hash with a dash in it
			ScriptName( "http://x/assets/RenderWorker-C2BJa-Y2.js" ),
		] )
			.toEqual(
				[ "RenderWorker", "PhysicsWorker", "plain", "RenderWorker" ],
			);
	} );

	it(
		"names workers by their script, other threads by process and thread",
		() => {
			const names = ThreadNames( Trace() );
			expect(
				[ names.get( "1:5" ), names.get( "1:6" ), names.get( "2:9" ) ],
			)
				.toEqual(
					[
						"RenderWorker",
						"PhysicsWorker",
						"GPU Process CrGpuMain",
					],
				);
			expect(
				ThreadNames(
					[
						{
							ph: "M",
							pid: 3,
							tid: 1,
							name: "thread_name",
							args: {},
						},
					],
				).get( "3:1" ),
			)
				.toBe( "" );
		},
	);

	it(
		"lists the long tasks, longest first, with what took their time",
		() => {
			const tasks = LongTasks( Trace(), 8 );
			expect( tasks ).toEqual( [
				{
					thread: "RenderWorker", ms: 40, atMs: 1,
					inside: [
						{ name: "FunctionCall Draw (RenderWorker:7)", ms: 25 },
						{ name: "MajorGC", ms: 9 },
						{ name: "FunctionCall (anonymous) (a:?)", ms: 1 },
					],
				},
				{
					thread: "GPU Process CrGpuMain", ms: 20, atMs: 3,
					inside: [
						{ name: "GLES2DecoderImpl::DoCompileShader", ms: 18 },
					],
				},
				{ thread: "PhysicsWorker", ms: 12, atMs: 2, inside: [] },
			] );
			expect( LongTasks( Trace(), 8, 1, 1 ) ).toEqual( [ {
				thread: "RenderWorker", ms: 40, atMs: 1,
				inside: [
					{ name: "FunctionCall Draw (RenderWorker:7)", ms: 25 },
				],
			} ] );
			expect( LongTasks( [], 8 ) ).toEqual( [] );
		},
	);

	it(
		"reads a trace file's events from its bytes, keeping only complete "
			+ "events and names",
		() => {
			const events = [
				{
					ph: "M",
					pid: 1,
					tid: 5,
					name: "thread_name",
					args: { name: "A \"{[" },
				},
				{
					ph: "X",
					pid: 1,
					tid: 5,
					name: "RunTask",
					ts: 10,
					dur: 9000,
					args: {},
				},
				{ ph: "I", pid: 1, tid: 5, name: "Instant", ts: 11 },
				{
					ph: "X", pid: 1, tid: 5, name: "FunctionCall", ts: 12,
					dur: 5,
					args: {
						data: {
							functionName: "F",
							url: "u.js",
							lineNumber: 3,
							extra: [ 1 ],
						},
					},
				},
				{
					ph: "X",
					pid: 1,
					tid: 5,
					name: "Plain",
					ts: 13,
					dur: 1,
					args: { data: { other: 1 } },
				},
			];
			const kept = [
				{
					ph: "M",
					name: "thread_name",
					pid: 1,
					tid: 5,
					ts: undefined,
					dur: undefined,
					args: { name: "A \"{[" },
				},
				{
					ph: "X",
					name: "RunTask",
					pid: 1,
					tid: 5,
					ts: 10,
					dur: 9000,
					args: undefined,
				},
				{
					ph: "X", name: "FunctionCall", pid: 1, tid: 5, ts: 12,
					dur: 5,
					args: {
						data: { url: "u.js", functionName: "F", lineNumber: 3 },
					},
				},
				{
					ph: "X",
					name: "Plain",
					pid: 1,
					tid: 5,
					ts: 13,
					dur: 1,
					args: undefined,
				},
			];
			const file = Buffer.from(
				JSON.stringify(
					{ metadata: { a: [ 1 ] }, traceEvents: events, other: {} },
				),
			);

			expect( ParseTraceEvents( file ) ).toEqual( kept );
			expect(
				ParseTraceEvents( Buffer.from( JSON.stringify( events ) ) ),
			).toEqual( kept );
			expect( ParseTraceEvents( Buffer.from( "{}" ) ) ).toEqual( [] );
			// what it reads feeds the long tasks
			expect( LongTasks( ParseTraceEvents( file ), 8 ) ).toEqual( [ {
				thread: "A \"{[", ms: 9, atMs: 0,
				inside: [
					{ name: "FunctionCall F (u:3)", ms: 0 },
					{ name: "Plain", ms: 0 },
				],
			} ] );
		},
	);

	it( "describes each long task in one line", () => {
		expect( DescribeTasks( LongTasks( Trace(), 8 ) ) ).toEqual( [
			"RenderWorker 40 ms at 1 ms: FunctionCall Draw (RenderWorker:7) 25 "
				+ "ms, "
				+ "MajorGC 9 ms, FunctionCall (anonymous) (a:?) 1 ms",
			"GPU Process CrGpuMain 20 ms at 3 ms: "
				+ "GLES2DecoderImpl::DoCompileShader 18 ms",
			"PhysicsWorker 12 ms at 2 ms: (nothing traced inside)",
		] );
	} );
} );
