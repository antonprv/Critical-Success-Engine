// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { CpuFrameFifo } from "../Source/Workers/Render/CpuFrameFifo";

describe( "the two CPU frame fence queues", () => {
	it(
		"starts at frame zero and limits Game to one completed render frame "
			+ "ahead",
		() => {
			const progress = vi.fn();
			const queue = new CpuFrameFifo<string>( progress );

			expect( [ queue.GameIssued, queue.Received, queue.RenderCompleted,
				queue.RhiCompleted, queue.RenderPending, queue.RhiPending,
				queue.PendingRenderFence ] ).toEqual( [0, 0, 0, 0, 0, 0, 0] );
			expect( queue.PeekRhi() ).toBeNull();
			expect( queue.Dispatch() ).toBe( false );
			expect( () => queue.CompleteRhi() ).toThrow( /does not match/ );
			expect( [ queue.Issue(), queue.Issue(), queue.CanIssue ] )
				.toEqual( [1, 2, false] );
			expect( () => queue.Issue() ).toThrow( /render CPU fence/ );
			expect( progress ).not.toHaveBeenCalled();
		},
	);

	it(
		"keeps three distinct frames in flight while the two CPU stages "
			+ "advance independently",
		() => {
			const queue = new CpuFrameFifo<string>( () => undefined );

			queue.Receive( queue.Issue(), "one" );
			queue.Receive( queue.Issue(), "two" );
			expect( queue.Dispatch() ).toBe( true );
			expect( [queue.RenderCompleted, queue.RhiCompleted] )
				.toEqual( [1, 0] );
			queue.Receive( queue.Issue(), "three" );
			expect( queue.GameIssued - queue.RhiCompleted ).toBe( 3 );
			expect( queue.Dispatch() ).toBe( true );
			expect( [queue.RenderCompleted, queue.PendingRenderFence,
				queue.RenderPending, queue.RhiPending] )
				.toEqual( [1, 2, 1, 2] );
			expect( queue.Dispatch() ).toBe( false );
			expect( queue.CanIssue ).toBe( false );
			expect( () => queue.CompleteRhi( 2 ) ).toThrow( /does not match/ );
			expect( queue.PeekRhi() )
				.toMatchObject( { FrameId: 1, Payload: "one" } );
			expect( queue.CompleteRhi( 1 ) ).toMatchObject( { FrameId: 1 } );
			expect( [queue.RenderCompleted, queue.RhiCompleted,
				queue.PendingRenderFence] ).toEqual( [2, 1, 0] );
			queue.Receive( queue.Issue(), "four" );
			expect( queue.GameIssued - queue.RhiCompleted ).toBe( 3 );
			expect( queue.Dispatch() ).toBe( true );
			expect( queue.PeekRhi() )
				.toMatchObject( { FrameId: 2, Payload: "two" } );
			expect( queue.CompleteRhi() ).toMatchObject( { FrameId: 2 } );
			expect( [queue.RenderCompleted, queue.RhiCompleted] )
				.toEqual( [3, 2] );
			expect( queue.Dispatch() ).toBe( true );
			expect( queue.CompleteRhi( 3 ) )
				.toMatchObject( { Payload: "three" } );
			expect( queue.CompleteRhi( 4 ) )
				.toMatchObject( { Payload: "four" } );
			expect( [queue.RenderCompleted, queue.RhiCompleted,
				queue.RenderPending, queue.RhiPending] )
				.toEqual( [4, 4, 0, 0] );
			expect( queue.PeekRhi() ).toBeNull();
			expect( queue.Dispatch() ).toBe( false );
		},
	);

	it(
		"keeps controls in FIFO order without treating them as completed "
			+ "frames",
		() => {
			const queue = new CpuFrameFifo<string>( () => undefined );

			queue.Control( "clear" );
			queue.Receive( queue.Issue(), "frame one" );
			queue.Control( "sync" );
			queue.Receive( queue.Issue(), "frame two" );
			queue.Control( "remove" );
			queue.Dispatch();
			expect( [queue.RenderCompleted, queue.RhiCompleted] )
				.toEqual( [0, 0] );
			queue.Dispatch();
			queue.Dispatch();
			queue.Dispatch();
			expect( queue.PendingRenderFence ).toBe( 2 );
			expect( queue.Dispatch() ).toBe( false );
			expect( queue.CompleteRhi( 0 ).Payload ).toBe( "clear" );
			expect( [queue.RhiCompleted, queue.PendingRenderFence] )
				.toEqual( [0, 2] );
			expect( queue.CompleteRhi().Payload ).toBe( "frame one" );
			expect( queue.PendingRenderFence ).toBe( 0 );
			expect( queue.Dispatch() ).toBe( true );
			expect( queue.CompleteRhi().Payload ).toBe( "sync" );
			expect( queue.RhiCompleted ).toBe( 1 );
			expect( queue.CompleteRhi().Payload ).toBe( "frame two" );
			expect( queue.CompleteRhi( 0 ).Payload ).toBe( "remove" );
			expect( [queue.RenderCompleted, queue.RhiCompleted] )
				.toEqual( [2, 2] );
		},
	);

	it(
		"retains immutable loading and ordinary packet payloads until their "
			+ "own CPU completion",
		() => {
			const queue = new CpuFrameFifo<Readonly<{
				Loading: boolean; Poses: readonly number[];
			}>>( () => undefined );
			const loading = Object.freeze(
				{ Loading: true, Poses: Object.freeze( [] ) },
			);
			const ordinary = Object.freeze(
				{ Loading: false, Poses: Object.freeze( [1, 2, 3] ) },
			);

			queue.Receive( queue.Issue(), loading );
			queue.Receive( queue.Issue(), ordinary );
			queue.Dispatch();
			const packet = queue.PeekRhi()!;

			expect( packet.Payload ).toBe( loading );
			// loading service needs no draw
			queue.CompleteRhi( packet.FrameId );
			expect( queue.RhiCompleted ).toBe( 1 );
			queue.Dispatch();
			expect( queue.PeekRhi()!.Payload ).toBe( ordinary );
			expect( queue.CompleteRhi( 2 ).Payload.Poses ).toEqual( [1, 2, 3] );
			expect( queue.RhiCompleted ).toBe( 2 );
			expect( loading ).toEqual( { Loading: true, Poses: [] } );
		},
	);

	it(
		"rejects unsolicited, skipped and repeated replies without changing "
			+ "queue ownership",
		() => {
			const queue = new CpuFrameFifo<string>( () => undefined );

			expect( () => queue.Receive( 1, "unsolicited" ) )
				.toThrow( /unissued/ );
			queue.Issue();
			queue.Issue();
			for ( const id of [0, -1, 2, NaN, Infinity, 1.5] ) {
				expect( () => queue.Receive( id, "invalid" ) )
					.toThrow( /out of order/ );
			}
			queue.Receive( 1, "owned" );
			expect( () => queue.Receive( 1, "repeat" ) )
				.toThrow( /out of order/ );
			expect( [queue.Received, queue.RenderPending] ).toEqual( [1, 1] );
			queue.Dispatch();
			expect( queue.CompleteRhi( 1 ).Payload ).toBe( "owned" );
		},
	);

	it(
		"notifies a scheduler only after committed frontend and backend "
			+ "progress",
		() => {
			const observed: number[][] = [];
			const queue = new CpuFrameFifo<string>( () => {
				observed.push( [queue.RenderCompleted, queue.RhiCompleted,
					queue.RenderPending, queue.RhiPending] );
			} );

			queue.Receive( queue.Issue(), "one" );
			expect( observed ).toEqual( [] );
			queue.Dispatch();
			expect( observed ).toEqual( [[1, 0, 0, 1]] );
			queue.CompleteRhi();
			expect( observed ).toEqual( [[1, 0, 0, 1], [1, 1, 0, 0]] );
		},
	);
} );
