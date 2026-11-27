// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	DYNAMIC_EDIT_FLOATS, SdfClient, ESdfDynamicFlags, ESdfShape,
	type SdfAppliedState,
} from "../Source/Index";

function Sample( epoch: number, ids: number[], x: number ): SdfAppliedState {
	const data = new Float32Array( ids.length * DYNAMIC_EDIT_FLOATS );

	for ( let i = 0; i < ids.length; i++ ) {
		data[i * DYNAMIC_EDIT_FLOATS] = x + i;
		data[i * DYNAMIC_EDIT_FLOATS + 3] = 1;
		data[i * DYNAMIC_EDIT_FLOATS + 7] = 1;
		data[i * DYNAMIC_EDIT_FLOATS + 18] = ESdfDynamicFlags.Physics;
	}
	return {
		Epoch: epoch,
		Version: 1,
		Ids: new Uint32Array( ids ),
		Data: data,
	};
}

function Client() {
	const client = new SdfClient( () => undefined );

	client.Load( null );
	const body = client.AddDynamic( {
		Shape: ESdfShape.Sphere, Position: [ 20, 0, 0 ],
		Flags: ESdfDynamicFlags.Physics,
	} );

	client.RecordPhysicsState( 0, 5, null );
	return { client, body };
}

function Positions( data: Float32Array ): number[] {
	return Array.from( { length: data.length / DYNAMIC_EDIT_FLOATS },
		( _, i ) => data[i * DYNAMIC_EDIT_FLOATS]! );
}

describe( "applied dynamic rendering", () => {
	it(
		"selects installed samples by frame time without changing targets",
		() => {
			const { client, body } = Client();

			client.AddDynamic(
				{ Shape: ESdfShape.Box, Position: [ 30, 0, 0 ] },
			);
			client.RecordPhysicsState(
				10,
				5,
				Sample( client.Epoch, [ body.Id ], 1 ),
			);
			client.RecordPhysicsState(
				13,
				5,
				Sample( client.Epoch, [ body.Id ], 2 ),
			);
			expect( Positions( client.TakeDynamicAt( 5, 9.5 )! ) )
				.toEqual( [ 30 ] );
			expect( Positions( client.TakeDynamicAt( 5, 11.5 )! ) )
				.toEqual( [ 1, 30 ] );
			expect( client.TakeDynamicAt( 5, 12.9 ) ).toBeNull();
			expect( Positions( client.TakeDynamicAt( 5, 13 )! ) )
				.toEqual( [ 2, 30 ] );
			expect( body.Position[0] ).toBe( 20 );
			client.UpdateDynamic( body.Id, { Position: [ 99, 0, 0 ] } );
			expect( Positions( client.TakeDynamicAt( 5, 13.5 )! ) )
				.toEqual( [ 2, 30 ] );
		},
	);

	it( "retains removed collider IDs until their installed removal", () => {
		const { client, body } = Client();

		client.RecordPhysicsState(
			10,
			5,
			Sample( client.Epoch, [ body.Id ], 1 ),
		);
		client.RemoveDynamic( body.Id );
		expect( Positions( client.TakeDynamicAt( 5, 10 )! ) ).toEqual( [ 1 ] );
		client.RecordPhysicsState( 14, 5, Sample( client.Epoch, [], 0 ) );
		expect( client.TakeDynamicAt( 5, 13 ) ).toBeNull();
		expect( client.TakeDynamicAt( 5, 14 ) ).toHaveLength( 0 );
	} );

	it(
		"keeps visual ordering and uses one copy during flag transitions",
		() => {
			const client = new SdfClient( () => undefined );

			client.Load( null );
			client.AddDynamic(
				{ Shape: ESdfShape.Box, Position: [ 30, 0, 0 ] },
			);
			const body = client.AddDynamic( {
				Shape: ESdfShape.Sphere, Flags: ESdfDynamicFlags.Physics,
				Position: [ 20, 0, 0 ],
			} );

			client.RecordPhysicsState( 0, 5, null );
			client.RecordPhysicsState(
				10,
				5,
				Sample( client.Epoch, [ body.Id ], 1 ),
			);
			client.UpdateDynamic( body.Id, { Flags: ESdfDynamicFlags.None } );
			expect( Positions( client.TakeDynamicAt( 5, 10 )! ) )
				.toEqual( [ 30, 1 ] );
			client.RecordPhysicsState( 11, 5, Sample( client.Epoch, [], 0 ) );
			expect( Positions( client.TakeDynamicAt( 5, 11 )! ) )
				.toEqual( [ 30, 20 ] );
		},
	);

	it( "reserves shader capacity for installed colliders", () => {
		const client = new SdfClient( () => undefined );

		client.Load( null );
		const ids = Array.from( { length: 16 }, () => client.AddDynamic( {
			Shape: ESdfShape.Sphere, Flags: ESdfDynamicFlags.Physics,
		} ).Id );

		client.RecordPhysicsState( 1, 5, Sample( client.Epoch, ids, 1 ) );
		ids.forEach( id => client.RemoveDynamic( id ) );
		for ( let i = 0; i < 16; i++ ) {
			client.AddDynamic(
				{ Shape: ESdfShape.Box, Position: [ 100 + i, 0, 0 ] },
			);
		}
		expect( Positions( client.TakeDynamicAt( 5, 1 )! ) ).toEqual(
			Array.from( { length: 16 }, ( _, i ) => i + 1 ),
		);
		client.RecordPhysicsState( 2, 5, Sample( client.Epoch, [], 0 ) );
		expect( Positions( client.TakeDynamicAt( 5, 2 )! ) ).toEqual(
			Array.from( { length: 16 }, ( _, i ) => i + 100 ),
		);
	} );

	it( "fences scenes, generations, invalidations and mutable input", () => {
		const { client, body } = Client();
		const state = Sample( client.Epoch, [ body.Id ], 1 );

		client.RecordPhysicsState( 10, 5, state );
		state.Data[0] = 99;
		state.Ids[0] = 88;
		expect( Positions( client.TakeDynamicAt( 5, 10 )! ) ).toEqual( [ 1 ] );
		client.RecordPhysicsState( 11, 5, null );
		expect( client.TakeDynamicAt( 5, 11 ) ).toHaveLength( 0 );
		client.RecordPhysicsState(
			0,
			6,
			Sample( client.Epoch, [ body.Id ], 2 ),
		);
		client.RecordPhysicsState(
			100,
			5,
			Sample( client.Epoch, [ body.Id ], 99 ),
		);
		expect( Positions( client.TakeDynamicAt( 6, 0 )! ) ).toEqual( [ 2 ] );
		expect( client.TakeDynamicAt( 5, 100 ) ).toHaveLength( 0 );
		client.RecordPhysicsState(
			0,
			6,
			Sample( client.Epoch, [ body.Id ], 99 ),
		);
		expect( Positions( client.TakeDynamicAt( 6, 0 )! ) ).toEqual( [ 2 ] );
		client.Load( null );
		client.AddDynamic(
			{ Shape: ESdfShape.Sphere, Flags: ESdfDynamicFlags.Physics },
		);
		client.RecordPhysicsState(
			20,
			6,
			Sample( client.Epoch - 1, [ 1 ], 99 ),
		);
		expect( client.TakeDynamicAt( 6, 20 ) ).toHaveLength( 0 );
		expect( client.TakeDynamicAt( 0, 0 ) ).toBeNull();
	} );

	it( "bounds retained samples and never substitutes a future sample", () => {
		const { client, body } = Client();

		for ( let step = 1; step <= 40; step++ ) {
			client.RecordPhysicsState( step, 5,
				Sample( client.Epoch, [ body.Id ], step ) );
		}
		expect( client.TakeDynamicAt( 5, 1 ) ).toHaveLength( 0 );
		expect( Positions( client.TakeDynamicAt( 5, 39.5 )! ) )
			.toEqual( [ 39 ] );
		expect( client.TakeDynamicAt( 5, null ) ).toHaveLength( 0 );
		expect( client.TakeDynamicAt( 5, NaN ) ).toBeNull();
	} );

	it( "ignores malformed state and supports legacy peers", () => {
		const client = new SdfClient( () => undefined );

		client.Load( null );
		client.AddDynamic( {
			Shape: ESdfShape.Sphere, Position: [ 20, 0, 0 ],
			Flags: ESdfDynamicFlags.Physics,
		} );
		expect( Positions( client.TakeDynamicAt( 0, null )! ) )
			.toEqual( [ 20 ] );
		client.RecordPhysicsState( 0, 5, null );
		for ( const [ step, epoch ] of [
			[ NaN, 5 ],
			[ -1, 5 ],
			[ 1, NaN ],
			[ 1, 0 ],
		] ) {
			client.RecordPhysicsState( step!, epoch!, null );
		}
		for ( const state of [
			Sample(
				client.Epoch,
				Array.from( { length: 17 }, ( _, i ) => i + 1 ),
				1,
			),
			{ ...Sample( client.Epoch, [ 1 ], 1 ), Data: new Float32Array() },
			Sample( client.Epoch, [ 0 ], 1 ),
			Sample( client.Epoch, [ 2, 1 ], 1 ),
		] ) {
			client.RecordPhysicsState( 1, 5, state );
		}
		expect( client.TakeDynamicAt( 5, 2 ) ).toHaveLength( 0 );
	} );
} );
