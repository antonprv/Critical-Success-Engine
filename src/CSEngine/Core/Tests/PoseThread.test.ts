// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dirname, resolve } from "node:path";
import { MessageChannel, Worker, threadId } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { createServer, type DevEnvironment, type ViteDevServer } from "vite";
import { expect, it } from "vitest";
import {
	MatchLivePoses, ReadLiveSnapshot,
} from "../../../CSEditor/Modules/SceneEdit/Source/LivePoses";
import { EGameLogicMsg } from "../Source/Workers/Common/CommonEnums";

const Here = dirname( fileURLToPath( import.meta.url ) );

interface Ready {
	kind: "ready";
	threadId: number;
	pid: number;
}

// A Node worker thread runs the real runtime. This is not the browser
// GameLogicWorker shell and not the packaged preview.
it( "captures authored poses on another game-logic thread", async () => {
	let server: ViteDevServer | null = null;
	let worker: Worker | null = null;

	try {
		server = await createServer( {
			configFile: resolve( Here, "../vitest.config.ts" ),
			logLevel: "error",
			server: {
				middlewareMode: true,
				hmr: false,
				watch: null,
			},
		} );
		worker = openWorker( server );
		const booted = await waitReady( worker );
		const saved = [
			{ Name: "Lamp" },
			{ Name: "Box", LocalId: "box" },
		];
		const first = ReadLiveSnapshot( await capture( worker ) );

		expect( booted.pid ).toBe( process.pid );
		expect( booted.threadId ).toBe( worker.threadId );
		expect( booted.threadId ).not.toBe( threadId );
		expect( booted.threadId ).toBeGreaterThan( 0 );
		expect( first?.sceneId ).toBe( "axes" );
		expect( first?.entities[0] ).toMatchObject( {
			sourceIndex: 0,
			pose: [2, 4, 3, 0, 0, 0, 1],
		} );
		expect( first?.entities[0]?.localEntityId ).toBeUndefined();
		expect( first?.entities[1] ).toMatchObject( {
			sourceIndex: 1,
			localEntityId: "box",
			pose: [0, 0, 0, 0, 0, 0, 1],
		} );
		expect( MatchLivePoses( first, "axes", saved ) ).toEqual( [
			{
				Name: "Lamp",
				Position: [2, 3, -4],
				Rotation: [0, 0, 0, 1],
			},
			{
				Name: "Box",
				Position: [0, 0, 0],
				Rotation: [0, 0, 0, 1],
			},
		] );
		const gone = waitDestroyed( worker );

		worker.postMessage( { kind: "destroy", name: "Lamp" } );
		await gone;
		const second = ReadLiveSnapshot( await capture( worker ) );

		expect( second?.entities ).toEqual( [{
			sourceIndex: 1,
			localEntityId: "box",
			pose: [0, 0, 0, 0, 0, 0, 1],
		}] );
		expect( MatchLivePoses( second, "axes", saved )
			?.map( ( pose ) => pose.Name ) ).toEqual( ["Box"] );
	} finally {
		await worker?.terminate();
		await server?.close();
	}
}, 180_000 );

function openWorker( server: ViteDevServer ): Worker {
	const worker = new Worker(
		new URL( "./PoseThreadHost.mjs", import.meta.url ),
		{
			execArgv: [],
			workerData: {
				entry: fileURLToPath(
					new URL( "./PoseThreadEntry.ts", import.meta.url ),
				),
			},
		},
	);

	worker.on( "message", ( message: unknown ) => {
		if ( !isRecord( message ) || message["kind"] !== "vite" ) {
			return;
		}
		void answer( server, worker, message );
	} );
	return worker;
}

function waitReady( worker: Worker ): Promise<Ready> {
	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			reject( new Error( "pose thread did not become ready" ) );
		}, 150_000 );
		let settled = false;
		const finish = ( run: () => void ): void => {
			if ( settled ) {
				return;
			}
			settled = true;
			clearTimeout( timer );
			run();
		};

		worker.on( "error", ( error ) => {
			finish( () => reject( error ) );
		} );
		worker.on( "exit", ( code ) => {
			if ( code !== 0 ) {
				finish( () => reject(
					new Error( `pose thread exited ${ code }` ),
				) );
			}
		} );
		worker.on( "message", ( message: unknown ) => {
			if ( !isRecord( message ) ) {
				return;
			}
			if ( message["kind"] === "ready" ) {
				finish( () => resolve( message as unknown as Ready ) );
			}
			if ( message["kind"] === "failed" ) {
				const text = message["message"];

				finish( () => reject( new Error(
					typeof text === "string" ? text : "pose thread failed",
				) ) );
			}
		} );
	} );
}

function waitDestroyed( worker: Worker ): Promise<void> {
	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			reject( new Error( "destroy was not acknowledged" ) );
		}, 10_000 );

		worker.on( "message", ( message: unknown ) => {
			if ( !isRecord( message ) || message["kind"] !== "destroyed" ) {
				return;
			}
			clearTimeout( timer );
			if ( message["found"] !== true ) {
				reject( new Error( "Lamp was not on the pose thread" ) );
				return;
			}
			resolve();
		} );
	} );
}

function capture( worker: Worker ): Promise<unknown> {
	const channel = new MessageChannel();

	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			reject( new Error( "pose reply timed out" ) );
		}, 10_000 );

		channel.port1.on( "message", ( snapshot: unknown ) => {
			clearTimeout( timer );
			channel.port1.close();
			resolve( snapshot );
		} );
		worker.postMessage( {
			type: EGameLogicMsg.CaptureAuthoredPoses,
			reply: channel.port2,
		}, [channel.port2] );
	} );
}

async function answer(
	server: ViteDevServer,
	worker: Worker,
	message: Record<string, unknown>,
): Promise<void> {
	const id = message["id"];

	try {
		const result = await fetchOnServer( server, message["payload"] );

		worker.postMessage( { kind: "vite-result", id, result } );
	} catch ( error ) {
		worker.postMessage( {
			kind: "vite-result",
			id,
			error: {
				message: error instanceof Error
					? error.message
					: String( error ),
				stack: error instanceof Error ? error.stack : undefined,
			},
		} );
	}
}

async function fetchOnServer(
	server: ViteDevServer,
	payload: unknown,
): Promise<unknown> {
	const body = isRecord( payload ) ? payload["data"] : null;
	const env = server.environments.ssr as DevEnvironment | undefined;

	if ( !env ) {
		throw new Error( "The SSR environment is not available." );
	}
	if ( !isRecord( body ) || typeof body["name"] !== "string"
		|| !Array.isArray( body["data"] ) ) {
		throw new Error( "Vite invoke payload is not a call." );
	}
	const name = body["name"];
	const data = body["data"] as unknown[];

	if ( name === "fetchModule" ) {
		const [id, importer, options] = data;

		if ( typeof id !== "string" ) {
			throw new Error( "fetchModule id is not a string." );
		}
		return env.fetchModule(
			id,
			typeof importer === "string" ? importer : undefined,
			options as Parameters<DevEnvironment["fetchModule"]>[2],
		);
	}
	if ( name === "getBuiltins" ) {
		return ( env.config.resolve.builtins ?? [] ).map( ( builtin ) => (
			typeof builtin === "string"
				? { type: "string", value: builtin }
				: {
					type: "RegExp",
					source: builtin.source,
					flags: builtin.flags,
				}
		) );
	}
	throw new Error( `Unknown vite invoke ${ name }.` );
}

function isRecord( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object";
}
