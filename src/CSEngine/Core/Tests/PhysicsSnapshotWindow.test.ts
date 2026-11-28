// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { FQuat } from "../Source/Engine/Math/Quat";
import * as AnswerApi from "../Source/Workers/Physics/PhysicsAnswerBuffer";
import * as RenderPosesApi from "../Source/Workers/Physics/PhysicsRenderPoseStore";
import * as SnapshotsApi from "../Source/Workers/Physics/PhysicsSnapshotSender";
import * as WasmApi from "../Source/Workers/Physics/PhysicsWasmLoader";
import * as QueriesApi from "../Source/Workers/Physics/PhysicsQueries";
import {
	CSPhysicsSnapshotSender,
} from "../Source/Workers/Physics/PhysicsSnapshotSender";
import {
	PhysicsSnapshotWindow,
} from "../Source/Workers/Render/PhysicsSnapshotWindow";
import {
	PhysicsSnapshotBufferLimit,
	PhysicsRenderPoseStride,
} from "../Source/Workers/Protocol/PhysicsRenderProtocol";
import type {
	FPhysicsToRenderMessage,
	FRenderToPhysicsMessage,
} from "../Source/Workers/Protocol/PhysicsRenderProtocol";
import { BODY_STRIDE } from "../Source/Workers/Protocol/TransformProtocol";

it( "keeps legacy physics worker constructor exports", () => {
	expect( AnswerApi.PhysicsAnswerBuffer ).toBe(
		AnswerApi.CSPhysicsAnswerBuffer,
	);
	expect( RenderPosesApi.PhysicsRenderPoseStore ).toBe(
		RenderPosesApi.CSPhysicsRenderPoseStore,
	);
	expect( SnapshotsApi.PhysicsSnapshotSender ).toBe(
		SnapshotsApi.CSPhysicsSnapshotSender,
	);
	expect( WasmApi.PhysicsWasmLoader ).toBe( WasmApi.CSPhysicsWasmLoader );
} );

it( "keeps the physics worker query constructor alias", () => {
	expect( QueriesApi.PhysicsQueries ).toBe( QueriesApi.CSPhysicsQueries );
} );

/** Real clone/transfer ownership, but deterministic message delivery. */
function Pipeline( copied = false ) {
	const toRender: FPhysicsToRenderMessage[] = [];
	const toPhysics: FRenderToPhysicsMessage[] = [];
	const renderPort = {
		onmessage: null as ( (
			event: { data: FPhysicsToRenderMessage; },
		) => void ) | null,
		postMessage(
			message: FRenderToPhysicsMessage,
			transfer: ArrayBuffer[],
		) {
			toPhysics.push( structuredClone( message, { transfer } ) );
		},
	};
	const physicsPort = {
		onmessage: null as ( (
			event: { data: FRenderToPhysicsMessage; },
		) => void ) | null,
		postMessage(
			message: FPhysicsToRenderMessage,
			transfer: ArrayBuffer[] = [],
		) {
			toRender.push(
				structuredClone(
					message,
					{ transfer: copied ? [] : transfer },
				),
			);
		},
	};
	const sender = new CSPhysicsSnapshotSender(
		physicsPort as unknown as MessagePort, copied ? true : undefined,
	);
	const window = new PhysicsSnapshotWindow(
		renderPort as unknown as MessagePort,
	);
	const Render = (): void => {
		while ( toRender.length ) {
			renderPort.onmessage!( { data: toRender.shift()! } );
		}
	};
	const Flush = (): void => {
		Render();
		while ( toPhysics.length ) {
			physicsPort.onmessage!( { data: toPhysics.shift()! } );
		}
	};
	const Send = ( step: number ): boolean => {
		const bodies = new Float64Array( BODY_STRIDE );

		bodies[0] = 42;
		bodies[1] = step * 10;
		bodies[7] = 1;
		const sent = sender.Send( step, 1, bodies.buffer );

		// The game logic's own snapshot was never transferred or changed.
		expect( bodies[0] ).toBe( 42 );
		expect( bodies[1] ).toBe( step * 10 );
		return sent;
	};
	const SendPoses = ( step: number, records: number[][] ): boolean => {
		const data = new Float64Array( records.flat() );

		return sender.SendPoses( step, records.length, data.buffer );
	};

	sender.Reset();
	Flush();
	return {
		sender,
		window,
		Send,
		SendPoses,
		Flush,
		Render,
		toRender,
		toPhysics,
		physicsPort,
		renderPort,
	};
}

describe( "direct physics snapshot ownership", () => {
	it( "rejects interpolation between snapshots with different bases", () => {
		const { sender, window, Flush } = Pipeline();
		const pose = Float64Array.of( 0, 42, 7, 1, 2, 3, 0, 0, 0, 1 );
		expect( sender.SendPoses( 1, 1, pose.buffer ) ).toBe( true );
		expect( sender.SendPoses( 2, 1, pose.buffer, "blender" ) ).toBe( true );
		Flush();
		const lease = window.Retain( 7 )!;

		try {
			expect( window.CheckTime( 7, lease.Epoch, 1.5 ) ).toBe( true );
			expect( window.PreparePoses( 7, lease.Epoch, 1, 1 ) )
				.not.toBeNull();
			expect( window.PreparePoses( 7, lease.Epoch, 1, 1.5 ) ).toBeNull();
			expect( window.PreparePoses( 7, lease.Epoch, 2, 2 ) )
				.not.toBeNull();
		} finally {
			window.Release( 7 );
			Flush();
		}
	} );

	it( "samples Blender poses from legacy and native physics worlds in the same render basis", () => {
		const { sender, window, Flush } = Pipeline();
		const s = Math.SQRT1_2;
		const legacy = Float64Array.of( 0, 42, 7, 1, 2, -3, 0, s, 0, s );
		const blender = Float64Array.of( 0, 42, 7, 5, 9, 6, 0, 0, s, s );
		expect( sender.SendPoses( 1, 1, legacy.buffer, "legacy" ) ).toBe( true );
		expect( sender.SendPoses( 2, 1, blender.buffer, "blender" ) ).toBe( true );
		Flush();
		const lease = window.Retain( 1 )!;
		const snapshot = window.Read( 1, 0 )!;
		expect( snapshot.Basis ).toBe( "blender" );
		expect( Array.from( new Float64Array( snapshot.Buffer, 0, PhysicsRenderPoseStride ) ) )
			.toEqual( [0, 42, 7, 1, 3, 2, 0, 0, s, s] );
		expect( legacy[5] ).toBe( -3 );

		const out = new Float64Array( 7 );
		expect( window.WritePose( 1, lease.Epoch, 1, 0, 42, 7, 1, out, 0 ) ).toBe( true );
		expect( Array.from( out ) ).toEqual( [1, 2, -3, 0, s, 0, s] );
		expect( window.WritePose( 1, lease.Epoch, 1.5, 0, 42, 7, 1, out, 0 ) ).toBe( true );
		expect( Array.from( out.slice( 0, 3 ) ) ).toEqual( [3, 4, -6] );
		expect( out[4] ).toBeCloseTo( s );
		expect( out[6] ).toBeCloseTo( s );
	} );

	for ( const copied of [false, true] ) {
		it(
			"owns full render pose records without transferring the store "
				+ `(copied=${ copied })`,
			() => {
				const { sender, window, Flush } = Pipeline( copied );
				const data = new Float64Array(
					[0, 42, 7, 1, 2, 3, 0, 0, 0, 1],
				);

				for ( let step = 1; step <= 2; step++ ) {
					expect( sender.SendPoses( step, 1, data.buffer ) )
						.toBe( true );
					Flush();
				}
				expect( window.Retain( 1 ) ).not.toBeNull();
				const snapshot = window.Read( 1, 0 )!;

				expect( snapshot.Format ).toBe( "render-poses" );
				expect( snapshot.BodyCount ).toBe( 1 );
				expect( window.Resources ).toMatchObject( {
					"PhysicsSnapshots.poseSnapshots": 2,
					"PhysicsSnapshots.poseBodies": 1,
				} );
				expect( Array.from( new Float64Array(
					snapshot.Buffer, 0, PhysicsRenderPoseStride,
				) ) ).toEqual( Array.from( data ) );
				data[3] = 999;
				expect( new Float64Array( snapshot.Buffer )[3] ).toBe( 1 );
				window.Release( 1 );
				window.Clear();
				Flush();
				expect( data.byteLength ).toBe( PhysicsRenderPoseStride * 8 );
			},
		);
	}

	it( "checks converted time against its pinned world and interval", () => {
		const { window, Send, Flush } = Pipeline();

		for ( let step = 10; step <= 13; step++ ) {
			Send( step );
		}
		Flush();
		window.Retain( 1 );
		expect( window.CheckTime( 1, 1, 11.5 ) ).toBe( true );
		expect( window.CheckTime( 1, 1, 10 ) ).toBe( true );
		expect( window.CheckTime( 1, 1, 13 ) ).toBe( true );
		expect( window.CheckTime( 1, 2, 11.5 ) ).toBe( false );
		expect( window.CheckTime( 1, 1, 9.99 ) ).toBe( false );
		expect( window.CheckTime( 1, 1, 13.01 ) ).toBe( false );
		expect( window.CheckTime( 2, 1, 11.5 ) ).toBe( false );
		expect( window.Resources ).toMatchObject( {
			"PhysicsSnapshots.timedFrames": 7,
			"PhysicsSnapshots.coveredFrames": 3,
		} );
	} );

	for ( const copied of [false, true] ) {
		it(
			`pins two disjoint windows through a burst (copied=${ copied })`,
			() => {
				const { window, Send, Flush } = Pipeline( copied );

				expect( window.Retain( 0 ) ).toBeNull();
				expect( window.Retain( 1 ) ).toBeNull();
				for ( let step = 0; step < 4; step++ ) {
					expect( Send( step ) ).toBe( true );
					Flush();
				}
				expect( window.Retain( 0 ) ).toBeNull();
				const first = window.Retain( 1 )!;
				const original = window.Read( 1, 0 )!;

				expect( window.Retain( 1 ) ).toBe( first );
				expect( first )
					.toMatchObject(
						{ Epoch: 1, FirstStep: 0, LastStep: 3, Count: 4 },
					);
				expect( window.Read( 1, -1 ) ).toBeNull();
				expect( window.Read( 1, 4 ) ).toBeNull();
				window.Release( 1 );
				Flush();
				expect( window.Resources["PhysicsSnapshots.held"] ).toBe( 4 );
				window.Retain( 1 );
				for ( let step = 4; step < 8; step++ ) {
					Send( step );
					Flush();
				}
				expect( window.Retain( 2 ) )
					.toMatchObject( { FirstStep: 4, LastStep: 7 } );
				expect( window.Retain( 3 ) ).toBeNull();
				for ( let step = 8; step < 200; step++ ) {
					expect( Send( step ) ).toBe( true );
					Flush();
					expect( window.Resources["PhysicsSnapshots.held"] )
						.toBeLessThanOrEqual( 12 );
				}
				// A late frame still reads the advertised steps, not the newest
				// four.
				expect( window.Read( 1, 0 ) ).toBe( original );
				expect( new Float64Array( original.Buffer )[1] ).toBe( 0 );
				expect( new Float64Array( window.Read( 2, 0 )!.Buffer )[1] )
					.toBe( 40 );
				expect( window.Resources ).toMatchObject( {
					"PhysicsSnapshots.held": 12, "PhysicsSnapshots.leases": 2,
				} );
				window.Release( 1 );
				Flush();
				expect( window.Read( 1, 0 ) ).toBeNull();
				expect( original.Buffer.byteLength === 0 ).toBe( !copied );
				expect( window.Retain( 3 ) )
					.toMatchObject( { FirstStep: 196, LastStep: 199 } );
				window.Clear();
				window.Release( 1 );
				window.Release( 0 );
				Flush();
				expect( window.Resources ).toMatchObject( {
					"PhysicsSnapshots.held": 0, "PhysicsSnapshots.bytes": 0,
					"PhysicsSnapshots.leases": 0,
					"PhysicsSnapshots.received": 200,
				} );
			},
		);
	}

	it(
		"reset and failure stop new leases without destroying replies in "
			+ "flight",
		() => {
			const { sender, window, Send, Flush, renderPort } = Pipeline();

			Send( 0 ); Send( 1 ); Flush();
			const old = window.Retain( 10 );

			sender.Reset(); Flush();
			expect( window.Retain( 10 ) ).toBe( old );
			expect( window.Retain( 11 ) ).toBeNull();
			Send( 2 ); Send( 3 ); Flush();
			expect( window.Retain( 11 ) )
				.toMatchObject( { Epoch: 2, FirstStep: 2, LastStep: 3 } );
			// A stale reset must not erase the current window.
			renderPort.onmessage!( { data: { Type: "reset", Epoch: 1 } } );
			sender.Fail(); Flush();
			Send( 4 ); Flush();
			expect( window.Retain( 12 ) ).toBeNull();
			expect( window.Read( 10, 0 )!.Epoch ).toBe( 1 );
			expect( window.CheckTime( 10, 1, 0.5 ) ).toBe( true );
			expect( window.Read( 11, 0 )!.Epoch ).toBe( 2 );
			window.Clear(); Flush();
			expect( window.Resources["PhysicsSnapshots.held"] ).toBe( 0 );
			sender.Reset(); Flush();
			Send( 5 ); Send( 6 ); Flush();
			expect( window.Retain( 12 ) )
				.toMatchObject( { Epoch: 3, FirstStep: 5, LastStep: 6 } );
		},
	);

	it(
		"backpressure is bounded; gaps and duplicate steps cannot advertise "
			+ "missing history",
		() => {
			const { window, Send, Flush, Render } = Pipeline();

			for ( let i = 0; i < PhysicsSnapshotBufferLimit; i++ ) {
				expect( Send( i ) ).toBe( true );
			}
			expect( Send( 50 ) ).toBe( false );
			Render();
			expect( Send( 51 ) ).toBe( false );
			const old = window.Retain( 1 );

			Flush();
			expect( Send( 100 ) ).toBe( true );
			Flush();
			expect( window.Retain( 2 ) ).toBeNull();
			expect( window.Retain( 1 ) ).toBe( old );
			Send( 100 ); Send( 99 ); Send( 101 ); Flush();
			expect( window.Retain( 2 ) )
				.toMatchObject( { FirstStep: 100, LastStep: 101 } );
			expect( window.Resources["PhysicsSnapshots.dropped"] ).toBe( 2 );
		},
	);

	it(
		"returns stale epochs and rejects duplicate or wrong-mode buffer "
			+ "credits",
		() => {
			for ( const copied of [false, true] ) {
				const {
					sender,
					Send,
					Render,
					Flush,
					toPhysics,
					toRender,
					physicsPort,
				} = Pipeline( copied );

				Send( 0 );
				const stale = toRender.shift()!;

				sender.Reset(); Render();
				toRender.push( stale ); Flush();
				for ( let i = 0; i < PhysicsSnapshotBufferLimit; i++ ) {
					expect( Send( i + 10 ) ).toBe( true );
				}
				const last = toRender.at( -1 )!;

				expect( last.Type ).toBe( "snapshot" );
				if ( last.Type !== "snapshot" ) {
					throw new Error( "expected a snapshot" );
				}
				physicsPort.onmessage!( { data: copied
					? {
						Type: "return",
						Id: last.Id,
						Buffer: new ArrayBuffer( 8 ),
					}
					: { Type: "release", Id: last.Id } } );
				expect( Send( 99 ) ).toBe( false );
				Render();
				const returned = toPhysics.shift()!;

				physicsPort.onmessage!( { data: returned } );
				expect( Send( 100 ) ).toBe( true );
				physicsPort.onmessage!( { data: returned } );
				expect( Send( 101 ) ).toBe( false );
				physicsPort.onmessage!( { data: { Type: "release", Id: 0 } } );
			}
		},
	);
} );

const Pose = (
	slot: number, id = 42, version = 7,
	pose = [0, 0, 0, 0, 0, 0, 1],
): number[] => [slot, id, version, ...pose];

describe( "sampling a pinned complete physics pose", () => {
	it(
		"matches shared nlerp for separated rotations and shortest-arc signs",
		() => {
			const unit = ( values: number[] ): number[] => {
				const length = Math.hypot( ...values );

				return values.map( ( value ) => value / length );
			};
			const pairs = [
				[[0, 0, 0, 1], [0, 1, 0, 0]],
				[unit( [1, 2, 3, 4] ), unit( [4, -3, 2, -1] )],
				[unit( [1, 2, 3, 4] ), unit( [-4, -3, -2, -1] )],
				[[0.5, 0.5, 0.5, 0.5], [-0.5, -0.5, -0.5, -0.5]],
			];

			for ( const [a, b] of pairs ) {
				const { window, SendPoses, Flush } = Pipeline();
				SendPoses( 70, [Pose( 3, 42, 7, [1, 2, 3, ...a!] )] );
				SendPoses( 71, [Pose( 3, 42, 7, [4, 5, 6, ...b!] )] );
				Flush(); window.Retain( 1 );
				for ( const alpha of [0.125, 0.375, 0.5, 0.875] ) {
					const expected = new Float64Array( 9 ).fill( 123 );
					const actual = new Float64Array( 9 ).fill( 123 );
					FQuat.NlerpInto( [...a!, ...b!], 0, 4, alpha, expected, 4 );
					expected.set(
						[1 + 3 * alpha, 2 + 3 * alpha, 3 + 3 * alpha],
						1,
					);
					expect(
						window.WritePose(
							1,
							1,
							70 + alpha,
							3,
							42,
							7,
							70,
							actual,
							1,
						),
					)
						.toBe( true );
					expect( actual ).toEqual( expected );
				}
				window.Clear();
			}
		},
	);

	it(
		"prepares a bound reader once and revokes it on release, reset and "
			+ "failure",
		() => {
			const { window, sender, SendPoses, Flush } = Pipeline();
			const records = new Float64Array( 12 );
			const out = new Float64Array( 9 ).fill( 123 );

			records.set( [42, 7, 1, 70, 2, 1], 6 );
			SendPoses( 70, [Pose( 3, 42, 7, [1, 0, 0, 0, 0, 0, 1] )] );
			SendPoses( 71, [Pose( 3, 42, 7, [3, 0, 0, 0, 0, 0, 1] )] );
			Flush(); window.Retain( 1 );
			const reader = window.PreparePoses( 1, 1, 2.5, 70.5 )!;

			expect( reader.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
				.toBe( true );
			expect( Array.from( out ) )
				.toEqual( [123, 2, 0, 0, 0, 0, 0, 1, 123] );
			for ( const [field, value] of [
				[0, 99],
				[1, 8],
				[2, 2],
				[3, 71],
				[4, 3],
				[5, 0],
			] ) {
				const original = records[6 + field!]!;

				records[6 + field!] = value!;
				out.fill( 123 );
				expect( reader.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
					.toBe( false );
				expect( Array.from( out ) ).toEqual( Array( 9 ).fill( 123 ) );
				records[6 + field!] = original;
			}
			expect( window.PreparePoses( 1, 1, 2.5, 71 ) ).toBe( reader );
			expect( reader.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
				.toBe( true );
			expect( out[1] ).toBe( 3 );
			window.Release( 1 );
			expect( reader.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
				.toBe( false );
			window.Retain( 2 );
			const failed = window.PreparePoses( 2, 1, 2.5, 70.5 )!;

			sender.Fail(); Flush();
			expect( failed.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
				.toBe( false );
			window.Clear(); sender.Reset(); Flush();
			SendPoses( 70, [Pose( 3 )] ); SendPoses( 71, [Pose( 3 )] ); Flush();
			window.Retain( 3 );
			const reset = window.PreparePoses( 3, 2, 2.5, 70.5 )!;

			sender.Reset(); Flush();
			expect( reset.WriteBoundPose( 3, 42, records, 6, out, 1 ) )
				.toBe( false );
		},
	);

	it(
		"interpolates changes to every pose field and holds a constant "
			+ "complete pose",
		() => {
			for ( let field = 0; field < 7; field++ ) {
				const { window, SendPoses, Flush } = Pipeline();
				const a = [0, 0, 0, 0, 0, 0, 1];
				const b = [...a];
				const out = new Float64Array( 7 );

				b[field] = field === 6 ? -1 : 1;
				SendPoses( 0, [Pose( 0, 42, 7, a )] );
				SendPoses( 1, [Pose( 0, 42, 7, b )] ); Flush();
				window.Retain( 1 );
				expect( window.WritePose( 1, 1, 0.5, 0, 42, 7, 0, out, 0 ) )
					.toBe( true );
				if ( field < 3 ) {
					expect( out[field] ).toBe( 0.5 );
				} else if ( field === 6 ) {
					// Antipodal rotations take the short arc.
					expect( out[6] ).toBe( 1 );
				} else {
					expect( out[field] ).toBeCloseTo( 1 / Math.sqrt( 5 ) );
					expect( out[6] ).toBeCloseTo( 2 / Math.sqrt( 5 ) );
				}
				window.Clear();
			}
		},
	);

	for ( const copied of [false, true] ) {
		it(
			"indexes reordered records and nlerps in place "
				+ `(copied=${ copied })`,
			() => {
				const { window, SendPoses, Flush } = Pipeline( copied );
				const a = Pose( 65, 42, 7, [2, 4, 6, 0, 0, 0, 1] );
				// Negative quaternion: the same shortest arc must be chosen.
				const b = Pose(
					65,
					42,
					7,
					[6, 8, 10, 0, -Math.SQRT1_2, 0, -Math.SQRT1_2],
				);

				SendPoses( 70, [Pose( -1 ), a, Pose( 2, 99 )] );
				SendPoses( 71, [Pose( 2, 99 ), b] );
				Flush(); window.Retain( 1 );
				const out = new Float64Array( 11 ).fill( 123 );
				const write = ( time: number ): boolean => window.WritePose(
					1, 1, time, 65, 42, 7, 70, out, 2,
				);

				expect( write( 70.5 ) ).toBe( true );
				expect( Array.from( out.slice( 2, 5 ) ) ).toEqual( [4, 6, 8] );
				expect( out[5] ).toBe( 0 );
				expect( out[6] ).toBeCloseTo( Math.sin( Math.PI / 8 ) );
				expect( out[7] ).toBe( 0 );
				expect( out[8] ).toBeCloseTo( Math.cos( Math.PI / 8 ) );
				expect( Array.from( out.slice( 0, 2 ) ) ).toEqual( [123, 123] );
				expect( Array.from( out.slice( 9 ) ) ).toEqual( [123, 123] );
				expect( write( 70 ) ).toBe( true );
				expect( Array.from( out.slice( 2, 9 ) ) )
					.toEqual( a.slice( 3 ) );
				expect( write( 71 ) ).toBe( true );
				expect( Array.from( out.slice( 2, 9 ) ) )
					.toEqual( b.slice( 3 ) );
				// A complete snapshot carries sleeping bodies too.
				expect( window.WritePose( 1, 1, 70.8, 2, 99, 7, 70, out, 2 ) )
					.toBe( true );
				expect( Array.from( out.slice( 2, 9 ) ) )
					.toEqual( [0, 0, 0, 0, 0, 0, 1] );
			},
		);
	}

	it(
		"rejects uncovered times, worlds and both lower bounds without writing",
		() => {
			const { window, SendPoses, Flush } = Pipeline();

			SendPoses( 70, [Pose( 0 )] ); SendPoses( 71, [Pose( 0 )] );
			Flush(); window.Retain( 1 );
			const out = new Float64Array( 7 ).fill( 123 );

			for ( const [frame, epoch, time, first] of [
				[0, 1, 70.5, 70], [2, 1, 70.5, 70], [1, 2, 70.5, 70],
				[1, 1, 69.9, 70], [1, 1, 71.1, 70], [1, 1, NaN, 70],
				[1, 1, Infinity, 70], [1, 1, 70.5, 71], [1, 1, 70, 71],
				[1, 1, 71, 72], [1, 1, 70.5, NaN],
			] ) {
				expect( window.WritePose(
					frame!, epoch!, time!, 0, 42, 7, first!, out, 0,
				) ).toBe( false );
				expect( Array.from( out ) ).toEqual( Array( 7 ).fill( 123 ) );
			}
			// Teleport/spawn at 71: the preceding interval cannot straddle it,
			// but the exact first accepted pose is allowed.
			expect( window.WritePose( 1, 1, 71, 0, 42, 7, 71, out, 0 ) )
				.toBe( true );
		},
	);

	for ( const endpoint of [0, 1] ) {
		for ( const changed of [
			[],
			[Pose( 1 )],
			[Pose( 0, 99 )],
			[Pose( 0, 42, 8 )],
		] ) {
			it(
				"requires slot, id and motion version at "
					+ `endpoint ${ endpoint }: ${ JSON.stringify( changed ) }`,
				() => {
					const { window, SendPoses, Flush } = Pipeline();
					const records = [[Pose( 0 )], [Pose( 0 )]];

					records[endpoint] = changed;
					SendPoses( 70, records[0]! ); SendPoses( 71, records[1]! );
					Flush(); window.Retain( 1 );
					const out = new Float64Array( 7 ).fill( 123 );

					expect( window.CheckTime( 1, 1, 70.5 ) ).toBe( true );
					expect(
						window.WritePose( 1, 1, 70.5, 0, 42, 7, 70, out, 0 ),
					)
						.toBe( false );
					expect( Array.from( out ) )
						.toEqual( Array( 7 ).fill( 123 ) );
				},
			);
		}
	}

	for ( const copied of [false, true] ) {
		it(
			"reads the pinned records after gaps and buffer reuse "
				+ `(copied=${ copied })`,
			() => {
				const { window, SendPoses, Flush } = Pipeline( copied );
				const out = new Float64Array( 7 );
				const Send = ( step: number ): void => {
					SendPoses(
						step,
						[Pose( 65, 42, 7, [step, 0, 0, 0, 0, 0, 1] )],
					);
					Flush();
				};

				Send( 0 ); Send( 1 ); window.Retain( 1 );
				Send( 10 ); // A missing step drops only the current window.
				expect( window.Retain( 2 ) ).toBeNull();
				Send( 11 ); window.Retain( 2 );
				for ( let step = 12; step < 40; step++ ) {
					Send( step );
				}
				const bytes = window.Resources["PhysicsSnapshots.indexBytes"]!;

				for ( let step = 40; step < 200; step++ ) {
					Send( step );
				}
				expect( window.Resources["PhysicsSnapshots.indexBytes"] )
					.toBe( bytes );
				expect( window.Resources["PhysicsSnapshots.held"] )
					.toBeLessThanOrEqual( 12 );
				expect( window.WritePose( 1, 1, 0.25, 65, 42, 7, 0, out, 0 ) )
					.toBe( true );
				expect( out[0] ).toBe( 0.25 );
				expect( window.WritePose( 2, 1, 10.5, 65, 42, 7, 0, out, 0 ) )
					.toBe( true );
				expect( out[0] ).toBe( 10.5 );
				window.Release( 1 ); Flush();
				expect( window.WritePose( 1, 1, 0.5, 65, 42, 7, 0, out, 0 ) )
					.toBe( false );
				window.Retain( 3 );
				expect( window.WritePose( 3, 1, 198.5, 65, 42, 7, 0, out, 0 ) )
					.toBe( true );
				expect( out[0] ).toBe( 198.5 );
				window.Clear(); Flush();
				expect( window.Resources["PhysicsSnapshots.bytes"] ).toBe( 0 );
			},
		);
	}

	it(
		"reset, failure and scene clear revoke sampling even with old leases",
		() => {
			const { window, sender, SendPoses, Flush } = Pipeline();
			const Send = ( step: number ): void => {
				SendPoses( step, [Pose( 0 )] ); Flush();
			};
			const out = new Float64Array( 7 );
			const Write = ( frame: number, epoch: number ): boolean => (
				window.WritePose(
					frame, epoch, 0.5, 0, 42, 7, 0, out, 0,
				)
			);

			Send( 0 ); Send( 1 ); window.Retain( 1 );
			expect( Write( 1, 1 ) ).toBe( true );
			sender.Reset(); Flush();
			expect( window.Read( 1, 0 ) ).not.toBeNull();
			expect( Write( 1, 1 ) ).toBe( false );
			expect( Write( 1, 2 ) ).toBe( false );
			Send( 0 ); Send( 1 ); window.Retain( 2 );
			expect( Write( 2, 2 ) ).toBe( true );
			sender.Fail(); Flush();
			expect( Write( 2, 2 ) ).toBe( false );
			window.Clear(); Flush();
			sender.Reset(); Flush();
			Send( 0 ); Send( 1 ); window.Retain( 1 );
			expect( Write( 1, 3 ) ).toBe( true );
			window.Clear(); Flush();
			expect( Write( 1, 3 ) ).toBe( false );
		},
	);

	it(
		"rejects legacy endpoints and clears indices when entries change "
			+ "format",
		() => {
			const { window, Send, SendPoses, Flush } = Pipeline();
			const out = new Float64Array( 7 ).fill( 123 );

			for ( let step = 0; step < 24; step++ ) {
				if ( step % 3 === 1 ) {
					Send( step );
				} else {
					SendPoses( step, [Pose( 0 )] );
				}
				Flush();
				if ( step > 0 ) {
					window.Retain( 1 );
					expect(
						window.WritePose(
							1,
							1,
							step - 0.5,
							0,
							42,
							7,
							0,
							out,
							0,
						),
					)
						.toBe( step % 3 === 0 );
					window.Release( 1 );
				}
			}
			window.Clear(); Flush();
			SendPoses( 24, [] ); SendPoses( 25, [] ); Flush();
			window.Retain( 1 );
			expect( window.WritePose( 1, 1, 24.5, 0, 42, 7, 0, out, 0 ) )
				.toBe( false );
		},
	);

	it(
		"rejects unbound and duplicate slots and forgets removed records",
		() => {
			const { window, SendPoses, Flush } = Pipeline();
			const out = new Float64Array( 7 ).fill( 123 );

			for ( let step = 0; step < 24; step++ ) {
				SendPoses( step, step % 2 === 0
					? [Pose( 65 ), Pose( -1 )] : [Pose( 0 ), Pose( 0 )] );
				Flush();
			}
			window.Retain( 1 );
			for ( const [time, slot] of [
				[22, -1],
				[22, 0],
				[23, 0],
				[23, 65],
			] ) {
				expect(
					window.WritePose( 1, 1, time!, slot!, 42, 7, 0, out, 0 ),
				)
					.toBe( false );
			}
			expect( Array.from( out ) ).toEqual( Array( 7 ).fill( 123 ) );
		},
	);
} );
