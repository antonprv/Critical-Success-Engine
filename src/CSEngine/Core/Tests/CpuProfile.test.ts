import { describe, expect, it, vi } from "vitest";
import { CpuProfiles, SlowCalls } from "../Perf/CpuProfile.mjs";

/** A profile node: its function, script and line, its children. */
function Node(
	id: number,
	name: string,
	children: number[] = [],
	url = "http://x/assets/Render.js?v=1",
) {
	return {
		id,
		callFrame: { functionName: name, url, lineNumber: id },
		children,
	};
}

describe( "the CPU profile's slow calls", () => {
	// (root) > Loop > Draw > [ Upload, Shadows ]; (root) > (idle)
	const profile = {
		nodes: [
			Node( 1, "(root)", [ 2, 6 ], "" ),
			Node( 2, "Loop", [ 3 ] ),
			Node( 3, "Draw", [ 4, 5 ] ),
			Node( 4, "Upload" ),
			Node( 5, "" ),
			Node( 6, "(idle)", [], "" ),
		],
		// a call of 2 ms (Draw, Upload), idle, a call of 6 ms (Upload x2,
		// anonymous, Draw), a sample of Loop alone
		samples: [ 3, 4, 6, 4, 4, 5, 3, 2 ],
		timeDeltas: [ 0, 1000, 1000, 1000, 2000, 2000, 1000, 1000 ],
	};

	it(
		"finds the calls of a function as runs of samples under it, and what "
			+ "the slow ones spent their time on",
		() => {
			const slow = SlowCalls( profile, "Draw", 4 );

			expect( slow.Calls ).toBe( 2 );
			expect( slow.Slow ).toBe( 1 );
			expect( slow.Ms ).toBe( 6 );
			expect( slow.Longest ).toBe( 6 );
			expect( slow.Sites ).toEqual( [
				{ Site: "Upload Render.js:5", Ms: 4 },
				{ Site: "(anonymous) Render.js:6", Ms: 1 },
				{ Site: "Draw Render.js:4", Ms: 1 },
			] );
			// every call when none is too short; the last sample lasts nothing
			expect( SlowCalls( profile, "Draw", 0, 1 ).Sites )
				.toEqual( [ { Site: "Upload Render.js:5", Ms: 5 } ] );
			expect( SlowCalls( profile, "Loop", 0 ).Calls ).toBe( 2 );
			// no call at all
			expect(
				SlowCalls(
					{
						nodes: [ Node( 1, "(root)", [], "" ) ],
						samples: [ 1 ],
						timeDeltas: [ 0 ],
					},
					"Draw",
					0,
				),
			)
				.toEqual( { Calls: 0, Slow: 0, Ms: 0, Longest: 0, Sites: [] } );
		},
	);

	it(
		"samples every thread attached when it starts, and gives each one's "
			+ "profile back (none for one gone)",
		async () => {
			const commands: [ string, unknown, string | undefined ][] = [];
			const debuggerLike = {
				sendCommand: vi.fn(
					async (
						method: string,
						params: unknown,
						session?: string,
					) => {
						commands.push( [ method, params, session ] );
						if ( session === "gone" ) {
							throw new Error( "no such session" );
						}
						return method === "Profiler.stop"
							? { profile: { id: session ?? "main" } }
							: {};
					},
				),
			};
			const cpu = new CpuProfiles(
				debuggerLike,
				() => (
					[
						[ undefined, "Main" ],
						[ "w1", "Render" ],
						[ "gone", "Mesh" ],
					]
				),
				250,
			);

			await cpu.Start();
			expect( commands )
				.toContainEqual(
					[ "Profiler.setSamplingInterval", { interval: 250 }, "w1" ],
				);
			expect( commands )
				.toContainEqual( [ "Profiler.start", {}, undefined ] );
			expect( await cpu.Stop() ).toEqual( [
				{ Thread: "Main", Profile: { id: "main" } },
				{ Thread: "Render", Profile: { id: "w1" } },
			] );
		},
	);

	it( "keeps generated columns for symbolizing slow calls", () => {
		const node = Node( 1, "Draw" );
		const withColumn = {
			...node,
			callFrame: { ...node.callFrame, columnNumber: 8 },
		};

		expect(
			SlowCalls(
				{ nodes: [withColumn], samples: [1, 1], timeDeltas: [0, 1000] },
				"Draw",
				0,
			).Sites,
		)
			.toEqual( [{ Site: "Draw Render.js:2:9", Ms: 1 }] );
	} );
} );
