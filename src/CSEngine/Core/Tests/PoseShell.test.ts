// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { threadId } from "node:worker_threads";
import type { Worker } from "node:worker_threads";
import type { ViteDevServer } from "vite";
import { expect, it } from "vitest";
import {
	MatchLivePoses, ReadLiveSnapshot,
} from "../../../CSEditor/Modules/SceneEdit/Source/LivePoses";
import { openPoseServer, openPoseWorker, waitKind } from
	"./PoseWorkerHarness";

const Saved = [
	{ Name: "Ground", LocalId: "entity-1" },
	{ Name: "Ball", LocalId: "entity-2" },
	{ Name: "Camera", LocalId: "entity-3" },
	{ Name: "Hints", LocalId: "entity-4" },
];

// The real GameLogicWorker module, evaluated on a Node worker thread.
// Packaged preview is not part of this run.
it( "forwards authored poses through the game-logic shell", async () => {
	let server: ViteDevServer | null = null;
	let worker: Worker | null = null;

	try {
		server = await openPoseServer();
		worker = openPoseWorker( server, "./PoseShellEntry.ts" );
		const ready = await waitKind( worker, "ready", 150_000 );
		const first = ReadLiveSnapshot( ready["snapshot"] );

		expect( ready["pid"] ).toBe( process.pid );
		expect( ready["threadId"] ).toBe( worker.threadId );
		expect( ready["threadId"] ).not.toBe( threadId );
		expect( ready["threadId"] ).toBeGreaterThan( 0 );
		// Logger flushes on beforeunload. Diagnostics listens first, then
		// the shell forwards main-thread messages.
		expect( ready["listenerTypes"] ).toEqual( [
			"beforeunload", "message", "message",
		] );
		expect( ready["listeners"] ).toBe( 2 );
		expect( first?.sceneId ).toBe( "bouncing-ball" );
		expect( first?.entities.map( ( entity ) => entity.pose ) )
			.toEqual( [
				[0, 0, -0.5, 0, 0, 0, 1],
				[0, 0, 5, 0, 0, 0, 1],
				[0, -13, 8.5, 0, 0, 0, 1],
				[0, 0, 0, 0, 0, 0, 1],
			] );
		expect( MatchLivePoses( first, "bouncing-ball", Saved ) )
			.toEqual( [
				{
					Name: "Ground",
					Position: [0, -0.5, 0],
					Rotation: [0, 0, 0, 1],
				},
				{
					Name: "Ball",
					Position: [0, 5, 0],
					Rotation: [0, 0, 0, 1],
				},
				{
					Name: "Camera",
					Position: [0, 8.5, 13],
					Rotation: [0, 0, 0, 1],
				},
				{
					Name: "Hints",
					Position: [0, 0, 0],
					Rotation: [0, 0, 0, 1],
				},
			] );
		const againWait = waitKind( worker, "again", 10_000 );

		worker.postMessage( { kind: "again" } );
		const again = await againWait;
		const second = ReadLiveSnapshot( again["snapshot"] );

		expect( second ).toEqual( first );
	} finally {
		await worker?.terminate();
		await server?.close();
	}
}, 180_000 );
