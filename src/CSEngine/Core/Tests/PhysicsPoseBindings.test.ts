// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	PhysicsPoseBindings,
} from "../Source/Workers/Render/PhysicsPoseBindings";

describe( "ordered physics pose bindings", () => {
	it(
		"keeps a dense confirmed list through growth, replacement and swap "
			+ "removal",
		() => {
			const bindings = new PhysicsPoseBindings();
			const update = ( slot: number, enabled = 1, version = 7 ): void => {
				bindings.Update(
					new Float64Array( [slot, 42, version, 3, 70, 2, enabled] ),
					1,
				);
			};
			const slots = (): number[] => Array.from(
				bindings.Slots.subarray( 0, bindings.Count ),
			);

			expect( slots() ).toEqual( [] );
			update( 1 ); update( 4 ); update( 200 );
			expect( slots() ).toEqual( [1, 4, 200] );
			update( 200, 1, 8 );
			expect( slots() ).toEqual( [1, 4, 200] );
			expect(
				Array.from( bindings.Records.subarray( 200 * 6, 200 * 6 + 6 ) ),
			)
				.toEqual( [42, 8, 3, 70, 2, 1] );
			update( 1, 0 );
			expect( slots() ).toEqual( [200, 4] );
			update( 200, 0 );
			expect( slots() ).toEqual( [4] );
			update( 4, 1, 0 );
			expect( slots() ).toEqual( [] );
			update( 4, 0 ); update( 1 ); update( 5000 );
			expect( slots() ).toEqual( [1, 5000] );
			bindings.Clear();
			expect( slots() ).toEqual( [] );
			update( 5000 ); update( 1 );
			expect( slots() ).toEqual( [5000, 1] );
		},
	);

	it( "requires identity, version, world, and both lower time bounds", () => {
		const bindings = new PhysicsPoseBindings();
		const record = new Float64Array( [0, 42, 7, 3, 70, 2, 1] );

		bindings.Update( new Float64Array( 0 ), 0 );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( false );
		bindings.Update( record, 1 );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( true );
		expect( bindings.CanSample( 0, 42, 7, 3, 2.5, 70.5 ) ).toBe( true );
		expect( bindings.CanSample( 0, 41, 7, 3, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 6, 3, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 2, 2.5, 70.5 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 69.99 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 1.99, 70 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, NaN, 70 ) ).toBe( false );
		expect( bindings.CanSample( 0, 42, 7, 3, 2, NaN ) ).toBe( false );
		expect( bindings.EntityId( 0 ) ).toBe( 42 );
		bindings.Update( new Float64Array( [200, 99, 8, 3, 71, 3, 1] ), 1 );
		expect( bindings.EntityId( 200 ) ).toBe( 99 );
		expect( bindings.EntityId( 999 ) ).toBeUndefined();
		expect( bindings.CanSample( 0, 42, 7, 3, 2, 70 ) ).toBe( true );
		record.fill( 0 ); // The transferred input can be returned immediately.
		expect( bindings.EntityId( 0 ) ).toBe( 42 );
		bindings.Clear();
		expect( bindings.IsConfirmed( 0 ) ).toBe( false );
		expect( bindings.IsConfirmed( 200 ) ).toBe( false );
	} );

	it(
		"applies pending, disabled, and recycled bindings in message order",
		() => {
			const bindings = new PhysicsPoseBindings();
			const update = ( values: number[] ): void => (
				bindings.Update( new Float64Array( values ), 1 )
			);

			for ( const record of [
				[0, 42, 7, 3, 70, 2, 0],
				[0, 42, 0, 3, 70, 2, 1],
				[0, 42, 7, 0, 70, 2, 1],
				[0, 42, 7, 3, -1, 2, 1],
				[0, 42, 7, 3, 70, -1, 1],
			] ) {
				update( record );
				expect( bindings.IsConfirmed( 0 ) ).toBe( false );
			}
			update( [0, 42, 7, 3, 70, 2, 1] );
			update( [0, 42, 8, 0, -1, -1, 1] ); // Teleport pending.
			expect( bindings.CanSample( 0, 42, 7, 3, 3, 71 ) ).toBe( false );
			update( [0, 99, 9, 3, 71, 3, 1] ); // Recycled slot.
			expect( bindings.CanSample( 0, 42, 7, 3, 3, 71 ) ).toBe( false );
			expect( bindings.CanSample( 0, 99, 9, 3, 3, 71 ) ).toBe( true );
		},
	);
} );
