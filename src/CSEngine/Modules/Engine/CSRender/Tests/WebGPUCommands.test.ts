// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	batchStats, beginBatch, endBatch, flush, submit,
} from "../Vendor/three/src/renderers/webgpu/utils/WebGPUCommands.js";

function Device() {
	const calls: number[][] = [];
	const queue = { submit: vi.fn( ( commands: number[] ) => {
		calls.push( [...commands] );
	} ) };

	return { queue, calls };
}

describe( "synchronous WebGPU submission scopes", () => {
	it(
		"keeps default submissions immediate and releases temporary command "
			+ "references",
		() => {
			const device = Device();

			expect( batchStats( device ) ).toBeNull();
			flush( device );
			endBatch( device );
			submit( device, 1 );
			submit( device, 2 );
			expect( device.calls ).toEqual( [[1], [2]] );
			expect( device.queue.submit.mock.calls[0]![0] ).toEqual( [null] );
			expect( batchStats( device ) ).toBeNull();
		},
	);

	it( "batches nested scopes in order and keeps diagnostics stable", () => {
		const device = Device();

		beginBatch( device );
		const stats = batchStats( device )!;
		flush( device );
		submit( device, 1 );
		beginBatch( device );
		submit( device, 2 );
		endBatch( device );
		expect( device.calls ).toEqual( [] );
		expect( stats )
			.toMatchObject(
				{ Commands: 2, Submissions: 0, Pending: 2, Depth: 1 },
			);
		endBatch( device );
		expect( device.calls ).toEqual( [[1, 2]] );
		expect( stats )
			.toMatchObject(
				{
					Commands: 2,
					Submissions: 1,
					MaxPending: 2,
					Pending: 0,
					Depth: 0,
				},
			);
		expect( stats.SubmitMs ).toBeGreaterThanOrEqual( 0 );
		expect( device.queue.submit.mock.calls[0]![0] ).toEqual( [] );
		endBatch( device );
		beginBatch( device );
		expect( batchStats( device ) ).toBe( stats );
		endBatch( device );
		submit( device, 3 );
		expect( device.calls ).toEqual( [[1, 2], [3]] );
	} );

	it(
		"flush barriers preserve a draw's uniforms before a later upload "
			+ "overwrites them",
		() => {
			let uniform = 10;
			const draws: number[] = [];
			const device = {
				queue: { submit: ( commands: ( () => void )[] ) => {
					for ( const command of commands ) {
						command();
					}
				} },
			};

			beginBatch( device );
			submit( device, () => draws.push( uniform ) );
			flush( device ); // the backend's upload/readback/lifetime barrier
			uniform = 20;
			submit( device, () => draws.push( uniform ) );
			endBatch( device );
			expect( draws ).toEqual( [10, 20] );
			expect( batchStats( device ) )
				.toMatchObject( { Commands: 2, Submissions: 2 } );
		},
	);

	it( "bounds retained commands and keeps devices independent", () => {
		const first = Device();
		const second = Device();

		beginBatch( first );
		beginBatch( second );
		for ( let command = 0; command < 65; command++ ) {
			submit( first, command );
		}
		submit( second, 100 );
		expect( first.calls )
			.toEqual( [Array.from( { length: 64 }, ( _, index ) => index )] );
		expect( batchStats( first ) )
			.toMatchObject( { Pending: 1, MaxPending: 64 } );
		expect( second.calls ).toEqual( [] );
		endBatch( first );
		endBatch( second );
		expect( first.calls[1] ).toEqual( [64] );
		expect( second.calls ).toEqual( [[100]] );
	} );

	it( "never retries a failed submission and permits a fresh scope", () => {
		const device = Device();
		const failure = new Error( "device lost" );

		device.queue.submit.mockImplementationOnce( () => {
			throw failure;
		} );
		beginBatch( device );
		submit( device, 1 );
		expect( () => endBatch( device ) ).toThrow( failure );
		expect( batchStats( device ) )
			.toMatchObject( { Depth: 0, Pending: 0, Submissions: 0 } );
		expect( device.queue.submit.mock.calls[0]![0] ).toEqual( [] );
		flush( device );
		endBatch( device );
		beginBatch( device );
		submit( device, 2 );
		endBatch( device );
		expect( device.calls ).toEqual( [[2]] );
		expect( device.queue.submit ).toHaveBeenCalledTimes( 2 );
	} );

	it(
		"releases default command references when immediate submit throws",
		() => {
			const device = Device();

			device.queue.submit.mockImplementationOnce( () => {
				throw new Error( "invalid command" );
			} );
			expect( () => submit( device, 1 ) ).toThrow( "invalid command" );
			expect( device.queue.submit.mock.calls[0]![0] ).toEqual( [null] );
			submit( device, 2 );
			expect( device.calls ).toEqual( [[2]] );
		},
	);
} );
