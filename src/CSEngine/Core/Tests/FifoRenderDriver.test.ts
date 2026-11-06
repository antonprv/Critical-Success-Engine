// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Trace, TraceKind } from "../Source/Engine/Diagnostics/Trace";
import { RendOpType } from "../Source/Workers/Common/CommonEnums";
import type {
	GameLogicToRenderMessage,
} from "../Source/Workers/Protocol/RenderGameLogicProtocol";
import {
	FifoRenderDriver, type FifoRenderCallbacks,
} from "../Source/Workers/Render/FifoRenderDriver";

afterEach( () => Trace.Stop() );

function Frame( frameId: number, loading = false ): GameLogicToRenderMessage {
	return {
		operation: RendOpType.Frame,
		frameId,
		loading,
		renderStep: frameId,
		entityCount: 0,
		buffer: new ArrayBuffer( 0 ),
		sdfDynamic: null,
	};
}

function Harness(
	changed: Partial<FifoRenderCallbacks> = {}, withDrawn = true,
) {
	const tasks: ( () => void )[] = [];
	const requests: number[] = [];
	const applied: GameLogicToRenderMessage[] = [];
	const drawn: number[] = [];
	const wake = vi.fn();
	const driver = new FifoRenderDriver( {
		Schedule: ( run ) => tasks.push( run ),
		Request: ( frameId ) => requests.push( frameId ),
		Apply: ( message ) => applied.push( message ),
		Wake: wake,
		...( withDrawn
			? { Drawn: ( frameId: number ) => drawn.push( frameId ) } : {} ),
		...changed,
	} );
	const Step = (): void => {
		const task = tasks.shift();

		if ( !task ) {
			throw new Error( "No frontend turn was queued" );
		}
		task();
	};
	const Drain = (): void => {
		let left = 100;

		while ( tasks.length > 0 ) {
			if ( left-- === 0 ) {
				throw new Error( "The frontend did not sleep" );
			}
			Step();
		}
	};

	return { driver, tasks, requests, applied, drawn, wake, Step, Drain };
}

describe( "the scheduled FIFO render driver", () => {
	it( "schedules coalesced turns without issuing requests inline", () => {
		const h = Harness();

		h.driver.After();
		h.driver.Service();
		expect( h.driver.Prepare() ).toBe( false );
		h.driver.Start();
		h.driver.Start();
		expect( h.tasks ).toHaveLength( 1 );
		expect( h.requests ).toEqual( [] );
		h.Step();
		expect( h.requests ).toEqual( [1, 2] );
		expect( h.tasks ).toEqual( [] );
		h.driver.Start();
		h.Drain();
		expect( h.requests ).toEqual( [1, 2] );
		expect( h.driver.Counters ).toEqual( {
			fifoGameIssued: 2, fifoReceived: 0, fifoRenderCompleted: 0,
			fifoRhiCompleted: 0, fifoRenderPending: 0, fifoRhiPending: 0,
		} );
	} );

	it( "holds every frame until its backend draw completes", () => {
		const h = Harness();
		const one = Frame( 1 );
		const two = Frame( 2 );
		const three = Frame( 3 );

		h.driver.Start();
		h.Drain();
		h.driver.Receive( one );
		h.driver.Receive( two );
		expect( h.applied ).toEqual( [] );
		h.Drain();
		expect( h.requests ).toEqual( [1, 2, 3] );
		h.driver.Receive( three );
		h.Drain();
		expect( h.driver.Counters ).toMatchObject( {
			fifoRenderCompleted: 1, fifoRhiCompleted: 0,
			fifoRenderPending: 1, fifoRhiPending: 2,
		} );
		h.driver.Service();
		expect( h.applied ).toEqual( [] );
		expect( h.driver.Prepare() ).toBe( true );
		expect( h.applied ).toEqual( [one] );
		expect( h.driver.Prepare() ).toBe( false );
		h.driver.Service();
		expect( h.applied ).toEqual( [one] );
		expect( h.driver.Counters.fifoRhiCompleted ).toBe( 0 );
		h.driver.After();
		h.driver.After();
		expect( h.drawn ).toEqual( [1] );
		h.Drain();
		expect( h.requests ).toEqual( [1, 2, 3, 4] );
		expect( h.driver.Prepare() ).toBe( true );
		h.driver.After();
		h.Drain();
		expect( h.driver.Prepare() ).toBe( true );
		h.driver.After();
		expect( h.applied ).toEqual( [one, two, three] );
		expect( h.drawn ).toEqual( [1, 2, 3] );
	} );

	it( "services ordered controls without waiting for a frame reply", () => {
		const h = Harness();
		const clear = { operation: RendOpType.ClearScene } as const;
		const sync = { operation: RendOpType.Sync, token: 17 } as const;
		const external = vi.fn();

		h.driver.Receive( clear );
		h.driver.External( external );
		h.driver.Receive( sync );
		expect( h.tasks ).toEqual( [] );
		h.driver.Start();
		h.Drain();
		expect( h.driver.Prepare() ).toBe( false );
		h.driver.Service();
		expect( h.applied ).toEqual( [clear, sync] );
		expect( external ).toHaveBeenCalledOnce();
		expect( h.drawn ).toEqual( [] );
		expect( h.driver.Counters ).toMatchObject( {
			fifoRenderCompleted: 0, fifoRhiCompleted: 0, fifoRhiPending: 0,
		} );
	} );

	it( "keeps resets and asset changes behind earlier frames", () => {
		const order: string[] = [];
		const h = Harness( {
			Apply: ( message ) => order.push(
				message.operation === RendOpType.Frame ? "frame" : "clear",
			),
			Drawn: ( frameId ) => order.push( `draw:${ frameId }` ),
		} );

		h.driver.Start();
		h.Drain();
		h.driver.Receive( Frame( 1 ) );
		h.driver.External( () => order.push( "asset" ) );
		h.driver.Receive( { operation: RendOpType.ClearScene } );
		h.Drain();
		h.driver.Service();
		expect( order ).toEqual( [] );
		h.driver.Prepare();
		h.driver.After();
		h.driver.Service();
		expect( order ).toEqual( ["frame", "draw:1", "asset", "clear"] );
	} );

	it( "completes loading frames through CPU fences without a draw", () => {
		const h = Harness( {}, false );
		const loading = Frame( 1, true );

		h.driver.Start();
		h.Drain();
		h.driver.Receive( loading );
		h.Drain();
		expect( h.driver.Prepare() ).toBe( false );
		h.driver.Service();
		h.Drain();
		expect( h.applied ).toEqual( [loading] );
		expect( h.driver.Counters.fifoRhiCompleted ).toBe( 1 );
		h.driver.Receive( Frame( 2 ) );
		h.Drain();
		expect( h.driver.Prepare() ).toBe( true );
		h.driver.After();
		expect( h.driver.Counters.fifoRhiCompleted ).toBe( 2 );
	} );

	it( "prepares no controls before Service consumes them", () => {
		const h = Harness();
		const run = vi.fn();

		h.driver.Start();
		h.driver.External( run );
		h.Drain();
		expect( h.driver.Prepare() ).toBe( false );
		expect( run ).not.toHaveBeenCalled();
		h.driver.Service();
		expect( run ).toHaveBeenCalledOnce();
	} );

	it( "retains frame ownership if backend application throws", () => {
		const h = Harness( {
			Apply: () => {
				throw new Error( "apply failed" );
			},
		} );

		h.driver.Start();
		h.Drain();
		h.driver.Receive( Frame( 1 ) );
		h.Drain();
		expect( () => h.driver.Prepare() ).toThrow( "apply failed" );
		h.driver.After();
		expect( h.driver.Counters ).toMatchObject( {
			fifoRhiCompleted: 0, fifoRhiPending: 1,
		} );
		expect( h.drawn ).toEqual( [] );
	} );

	it( "rejects unsolicited responses before applying any data", () => {
		const h = Harness();

		expect( () => h.driver.Receive( Frame( 1 ) ) ).toThrow( /unissued/ );
		expect( h.applied ).toEqual( [] );
		expect( h.tasks ).toEqual( [] );
	} );

	it( "publishes the two CPU fence counters while recording", () => {
		const h = Harness();

		Trace.Start();
		h.driver.Start();
		h.Drain();
		h.driver.Receive( Frame( 1 ) );
		h.driver.Receive( Frame( 2 ) );
		h.Drain();
		h.driver.Prepare();
		h.driver.After();
		const trace = Trace.Stop();
		const rows: ( string | number | undefined )[][] = [];

		for ( let at = 0; at < trace.Events.length; at += 4 ) {
			rows.push( [trace.Events[at], trace.Names[trace.Events[at + 1]!],
				trace.Events[at + 3]] );
		}
		expect( rows ).toContainEqual(
			[TraceKind.Counter, "fifoRenderCompleted", 1],
		);
		expect( rows ).toContainEqual(
			[TraceKind.Counter, "fifoRhiCompleted", 1],
		);
		expect( rows.some( ( row ) => row[0] === TraceKind.Wait
			&& row[1] === "fifo.renderCpuFence" ) ).toBe( true );
	} );
} );
