// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	PhysicsSnapshotSender,
} from "../Source/Workers/Physics/PhysicsSnapshotSender";
import {
	PhysicsSnapshotWindow,
} from "../Source/Workers/Render/PhysicsSnapshotWindow";
import {
	PhysicsSnapshotBufferLimit,
	PhysicsRenderPoseStride,
} from "../Source/Workers/Protocol/PhysicsRenderProtocol";
import type {
	PhysicsToRenderMessage,
	RenderToPhysicsMessage,
} from "../Source/Workers/Protocol/PhysicsRenderProtocol";
import { BODY_STRIDE } from "../Source/Workers/Protocol/TransformProtocol";

/** Real clone/transfer ownership, but deterministic message delivery. */
function Pipeline( copied = false ) {
	const toRender: PhysicsToRenderMessage[] = [];
	const toPhysics: RenderToPhysicsMessage[] = [];
	const renderPort = {
		onmessage: null as ( (
			event: { data: PhysicsToRenderMessage; },
		) => void ) | null,
		postMessage(
			message: RenderToPhysicsMessage,
			transfer: ArrayBuffer[],
		) {
			toPhysics.push( structuredClone( message, { transfer } ) );
		},
	};
	const physicsPort = {
		onmessage: null as ( (
			event: { data: RenderToPhysicsMessage; },
		) => void ) | null,
		postMessage(
			message: PhysicsToRenderMessage,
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
	const sender = new PhysicsSnapshotSender(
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

	sender.Reset();
	Flush();
	return {
		sender,
		window,
		Send,
		Flush,
		Render,
		toRender,
		toPhysics,
		physicsPort,
		renderPort,
	};
}

describe( "direct physics snapshot ownership", () => {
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
