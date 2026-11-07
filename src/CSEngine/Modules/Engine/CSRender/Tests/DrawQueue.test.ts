/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { DrawQueue } from "../Source/DrawQueue";

const Key = (
	pipeline: number,
	mesh: number,
	lod: number,
	distance: number,
	transparent = false,
) => [ pipeline, mesh, lod, distance, transparent ] as const;

describe( "the draw queue", () => {
	it( "sorts opaque by pipeline, mesh, LOD and distance, then transparent far first", () => {
		const queue = new DrawQueue();

		queue.Sort();
		expect( queue.Runs( new Uint32Array( 4 ) ) ).toBe( 0 );
		queue.Push( ...Key( 2, 1, 0, 1 ) );
		queue.Push( ...Key( 1, 2, 0, 5 ) );
		queue.Push( ...Key( 1, 1, 1, 1 ) );
		queue.Push( ...Key( 1, 1, 0, 9 ) );
		queue.Push( ...Key( 1, 1, 0, 2 ) );
		queue.Push( ...Key( 1, 1, 0, 3, true ) );
		queue.Push( ...Key( 1, 1, 0, 40, true ) );
		queue.Push( ...Key( 1, 1, 1, 40, true ) );
		queue.Push( ...Key( 1, 1, 0, 10, true ) );
		queue.Push( ...Key( 1, 1, 0, 20, true ) );
		queue.Sort();
		expect( Array.from( queue.Order.subarray( 0, queue.Count ) ) )
			.toEqual( [ 4, 3, 2, 1, 0, 6, 7, 9, 8, 5 ] );
		const starts = new Uint32Array( 8 );

		expect( queue.Runs( starts ) ).toBe( 7 );
		expect( Array.from( starts.subarray( 0, 7 ) ) )
			.toEqual( [ 0, 2, 3, 4, 5, 6, 7 ] );
		expect( queue.Runs( new Uint32Array( 0 ) ) ).toBe( 7 );
		queue.Clear();
		queue.Push( ...Key( 1, 1, 0, -4 ) );
		queue.Push( ...Key( 1, 1, 0, 999999 ) );
		queue.Sort();
		expect( Array.from( queue.Order.subarray( 0, 2 ) ) ).toEqual( [ 0, 1 ] );
	} );

	it( "grows the key buffers and keeps them for the next frame", () => {
		const queue = new DrawQueue();

		for ( let i = 0; i < 20; i++ ) {
			queue.Push( 1, i, 0, 0, false );
		}
		queue.Sort();
		expect( queue.Order[0] ).toBe( 0 );
		expect( queue.Order[19] ).toBe( 19 );
		const order = queue.Order;

		queue.Clear();
		queue.Push( 3, 1, 0, 1, false );
		queue.Push( 2, 1, 0, 1, false );
		queue.Sort();
		expect( queue.Order ).toBe( order );
		expect( Array.from( queue.Order.subarray( 0, 2 ) ) ).toEqual( [ 1, 0 ] );
	} );
} );
