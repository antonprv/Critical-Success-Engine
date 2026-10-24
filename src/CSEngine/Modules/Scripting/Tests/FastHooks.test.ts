// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { DataStream, Encode, MessagePackReader } from "@cse/datastream";
import {
	Hook, MoreResults, ScriptRuntime, TransformStride, type FastHooks,
	type InputSnapshot, type ScriptBackend, type ScriptHostWorld,
} from "../Source/Index.ts";

const Results = ( logs: [number, string][] ) => Encode( {
	Transforms: new Uint8Array(),
	Stream: [],
	Toasts: [],
	Hud: {},
	Logs: logs,
	Destroy: [],
	Errors: [],
} );

/**
 * A backend with fast hook runs: a pose area of `capacity` poses that "C#"
 * moves (each pose in goes back with x + 1), and MessagePack batches recorded.
 */
function Backend( capacity: number ) {
	let area = new Float64Array( capacity * TransformStride );
	const batches: unknown[][] = [];
	const runs: number[][] = [];
	let more = false;
	const hooks: FastHooks = {
		Poses: () => area,
		Grow: ( count ) => {
			area = new Float64Array( count * TransformStride );
		},
		Run: ( hook, dt, elapsed, frameCount, physicsStepCount, count ) => {
			runs.push(
				[ hook, dt, elapsed, frameCount, physicsStepCount, count ],
			);
			// the area moves in the run (it grew on the C# side)
			const moved = new Float64Array( area.length );

			moved.set( area );
			area = moved;
			for ( let i = 0; i < count; i++ ) {
				area[i * TransformStride + 1]! += 1;
			}
			return more ? count | MoreResults : count;
		},
		TakeResults: () => Results( [ [ 0, "from C#" ] ] ),
	};
	const backend: ScriptBackend = {
		Names: [ "A" ],
		Run: ( commands ) => {
			batches.push(
				new MessagePackReader( commands ).Read() as unknown[],
			);
			return Results( [] );
		},
		Hooks: hooks,
	};

	return {
		backend, batches, runs,
		More: ( value: boolean ) => {
			more = value;
		},
	};
}

const World = (): ScriptHostWorld & { Written: number[][]; } => {
	const written: number[][] = [];

	return {
		Written: written,
		ReadTransform: ( entity, out, offset ) => {
			if ( entity === 99 ) {
				return false;
			} // gone
			out.set( [ 0, 0, 0, 0, 0, 0, 1 ], offset );
			return true;
		},
		WriteTransform: ( entity, pose, offset ) => {
			written.push( [ entity, ...pose.subarray( offset, offset + 7 ) ] );
		},
		DestroyEntity: vi.fn(),
		Toast: vi.fn(),
		SetHud: vi.fn(),
		Log: vi.fn(),
		ComponentFailed: vi.fn(),
	};
};

const Phase = { Elapsed: 2.5, FrameCount: 3, PhysicsStepCount: 4 };

const Input = ( down: string[], pressed: string[], turn = 0, x = 0 ) => ( {
	Down: down, JustPressed: pressed, Values: { Turn: turn },
	Move: [ x, 0 ] as [ number, number ],
} );

describe( "hook runs without MessagePack (FastHooks)", () => {
	it(
		"a hook alone goes as numbers and poses in shared memory; the poses "
			+ "that changed come back",
		() => {
			const { backend, batches, runs } = Backend( 1 );
			const world = World();
			const scripts = new ScriptRuntime(
				backend,
				new DataStream(),
				world,
			);

			for ( const entity of [ 5, 6, 99 ] ) {
				scripts.Create( entity, "E", "A", {} );
			}
			// the creations go first, the MessagePack way
			scripts.RunHook( Hook.Update, 0.1, Phase );
			expect( batches ).toHaveLength( 1 );
			scripts.RunHook( Hook.Update, 0.1, Phase );
			expect( batches ).toHaveLength( 1 );
			// the area grew for three entities; the gone one isn't sent
			expect( runs ).toEqual( [ [ Hook.Update, 0.1, 2.5, 3, 4, 2 ] ] );
			expect( world.Written )
				.toEqual(
					[ [ 5, 1, 0, 0, 0, 0, 0, 1 ], [ 6, 1, 0, 0, 0, 0, 0, 1 ] ],
				);
		},
	);

	it( "more than poses (logs, toasts...) is taken as MessagePack", () => {
		const { backend, More } = Backend( 4 );
		const world = World();
		const scripts = new ScriptRuntime( backend, new DataStream(), world );

		scripts.Create( 5, "E", "A", {} );
		scripts.RunHook( Hook.Update, 0.1, Phase );
		More( true );
		scripts.RunHook( Hook.Update, 0.1, Phase );
		expect( world.Log ).toHaveBeenCalledWith( 0, "from C#" );
	} );

	it(
		"the input goes only when it changed (C# keeps the last), the "
			+ "MessagePack way",
		() => {
			const { backend, batches, runs } = Backend( 4 );
			const scripts = new ScriptRuntime(
				backend,
				new DataStream(),
				World(),
			);
			const inputPhase = ( input: InputSnapshot ) => (
				scripts.RunHook(
					Hook.InputUpdate,
					0.1,
					{ ...Phase, Input: () => input },
				)
			);

			scripts.Create( 5, "E", "A", {} );
			inputPhase( Input( [ "Jump" ], [ "Jump" ] ) );
			expect( batches ).toHaveLength( 1 );
			// the same (other arrays, same contents): fast
			inputPhase( Input( [ "Jump" ], [ "Jump" ] ) );
			expect( [ batches.length, runs.length ] ).toEqual( [ 1, 1 ] );
			// each change sends it again
			for ( const input of [
				Input( [ "Jump" ], [] ),
				Input( [ "Run" ], [] ),
				Input( [ "Run" ], [], 1 ),
				Input( [ "Run" ], [], 1, 1 ),
				{ ...Input( [ "Run" ], [], 1, 1 ), Values: {} },
			] ) {
				inputPhase( input );
			}
			expect( batches ).toHaveLength( 6 );
			// another hook carries no input: fast
			scripts.RunHook(
				Hook.Update,
				0.1,
				{ ...Phase, Input: () => Input( [], [] ) },
			);
			expect( [ batches.length, runs.length ] ).toEqual( [ 6, 2 ] );
		},
	);
} );
