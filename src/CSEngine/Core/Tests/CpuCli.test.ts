// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ETraceKind } from "../Source/Engine/Diagnostics/Trace";
import {
	EncodeTrace,
	type FCseTraceFile,
} from "../Source/Engine/Diagnostics/CseTrace";

it(
	"reads a saved CPU trace and resolves its sampled sites from the CLI",
	() => {
		const folder = mkdtempSync( join( tmpdir(), "cse-cpu-cli-" ) );
		const trace = join( folder, "capture.csetrace" );
		const map = join( folder, "x.js.map" );
		const file: FCseTraceFile = {
			Format: 1, Kind: "csetrace", Title: "CLI", Started: 1000,
			Ended: 2000,
			Resources: [
				{
					Url: "/asset.bin",
					Initiator: "fetch",
					Start: 900,
					Ms: 12,
					TransferBytes: 30,
					DecodedBytes: 40,
				},
			],
			Threads: [
				{
					Thread: "Main",
					Names: ["Frame"],
					Events: new Float64Array( [ETraceKind.Frame, 0, 1000, 1] ),
					Truncated: false,
				},
			], Bookmarks: [],
			Host: {
				Gc: [],
				Clock: { TraceUs: 0, EpochMs: 1000 },
				Collected: [
					{
						Thread: "Main",
						Site: "a x.js:1:1",
						Bytes: 1024,
						Count: 1,
					},
				],
				Cpu: [{
					Thread: "Main", Profile: { startTime: 0, endTime: 1000,
						nodes: [
							{
								id: 1,
								callFrame: {
									functionName: "a",
									url: "http://localhost/x.js",
									lineNumber: 0,
									columnNumber: 0,
								},
							},
						],
						samples: [1, 1], timeDeltas: [0, 1000] },
				}],
			},
		};

		try {
			writeFileSync( trace, EncodeTrace( file, true ) );
			writeFileSync(
				map,
				JSON.stringify(
					{
						version: 3,
						file: "x.js",
						sources: ["src.ts"],
						names: ["tick"],
						mappings: "AAAAA",
					},
				),
			);
			const output = execFileSync(
				process.execPath,
				["Perf/Profile.mjs", "--read", trace, "--symbols", folder],
				{ encoding: "utf8" },
			);

			expect( output ).toContain( "-- symbols: 1 maps" );
			expect( output )
				.toContain(
					"12.00 ms  30 transferred / 40 decoded bytes  fetch  "
						+ "/asset.bin",
				);
			expect( output )
				.toContain(
					"tick (src.ts:1:1)  self 1.00 ms  inclusive 1.00 ms",
				);
			expect( output ).toContain( "1 KB  tick (src.ts:1:1)" );
			expect( output )
				.toContain(
					"sampled Main tick (src.ts:1:1) self 1.00 ms (coverage may "
						+ "be partial)",
				);
		} finally {
			unlinkSync( trace );
			unlinkSync( map );
			rmdirSync( folder );
		}
	},
);
